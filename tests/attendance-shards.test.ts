import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { isValidR2ShardName } from '../server/r2Config.ts';
import {
  appendStudentSectionHistory,
  buildMonthlySummaryShard,
  packLeaveMonthRecords,
  packSectionMonthAttendance,
  packTeacherMonthAttendance,
  resolveStudentSectionIdsForMonth,
  sliceSectionShardForDate,
  unpackLeaveMonthRecords,
  unpackSectionMonthAttendance,
  unpackTeacherMonthAttendance,
} from '../src/utils/attendanceShards.ts';
import {
  queryAttendanceOnDemand,
  syncPartitionedAttendanceShards,
} from '../server/attendanceShardStore.ts';
import type {
  AttendanceRecord,
  ClassSection,
  LeaveRequest,
  StudentRecord,
  TeacherAttendanceRecord,
} from '../src/types/school.ts';

describe('R2 dynamic attendance shard naming & traversal guard', () => {
  test('accepts core, index, and partitioned attendance shard names', () => {
    assert.equal(isValidR2ShardName('roster'), true);
    assert.equal(isValidR2ShardName('attendance-index'), true);
    assert.equal(isValidR2ShardName('sections/cls-10a/attendance/2026-12'), true);
    assert.equal(isValidR2ShardName('teacher-attendance/2026-12'), true);
    assert.equal(isValidR2ShardName('leaves/2026-12'), true);
    assert.equal(isValidR2ShardName('attendance-summary/2026-12'), true);
  });

  test('rejects invalid paths and traversal attempts', () => {
    assert.equal(isValidR2ShardName('../secrets'), false);
    assert.equal(isValidR2ShardName('sections/../attendance/2026-12'), false);
    assert.equal(isValidR2ShardName('sections/cls-1/attendance/2026-13'), false);
    assert.equal(isValidR2ShardName('teacher-attendance/2026-00'), false);
    assert.equal(isValidR2ShardName('unknown-shard'), false);
  });
});

describe('Compact monthly section attendance packing & edge slicing', () => {
  const sectionMeta: ClassSection = {
    id: 'cls-9a',
    instituteId: 'inst-1',
    name: 'Class 9 - A',
    gradeLevel: 'Class 9',
    section: 'A',
    classTeacherId: 'tch-1',
    room: '104',
    subjects: ['Math'],
    academicYear: '2026–2027',
  };

  test('packs statuses, notes, and overrides accurately with massive byte savings', () => {
    const records: AttendanceRecord[] = [
      {
        id: 'att-stu1-2026-12-01',
        instituteId: 'inst-1',
        studentId: 'stu-1',
        classId: 'cls-9a',
        date: '2026-12-01',
        status: 'present',
        markedBy: 'Admin User',
        updatedAt: '2026-12-01T08:15:00.000Z',
      },
      {
        id: 'att-stu1-2026-12-05',
        instituteId: 'inst-1',
        studentId: 'stu-1',
        classId: 'cls-9a',
        date: '2026-12-05',
        status: 'late',
        markedBy: 'Teacher Khan',
        note: 'Bus delayed',
        updatedAt: '2026-12-05T08:40:00.000Z',
      },
      {
        id: 'att-stu2-2026-12-01',
        instituteId: 'inst-1',
        studentId: 'stu-2',
        classId: 'cls-9a',
        date: '2026-12-01',
        status: 'absent',
        markedBy: 'Admin User',
        updatedAt: '2026-12-01T08:15:00.000Z',
      },
      {
        id: 'att-stu2-2026-12-18',
        instituteId: 'inst-1',
        studentId: 'stu-2',
        classId: 'cls-9a',
        date: '2026-12-18',
        status: 'excused',
        markedBy: 'Admin User',
        note: 'Sports event',
        updatedAt: '2026-12-18T09:00:00.000Z',
      },
      {
        id: 'att-stu3-2026-12-01',
        instituteId: 'inst-1',
        studentId: 'stu-3',
        classId: 'cls-9a',
        date: '2026-12-01',
        status: 'present',
        markedBy: 'Admin User',
        updatedAt: '2026-12-01T08:15:00.000Z',
      },
    ];
    // Give stu-2 on day 1 a different marker so dominant day-1 marker is Admin User and stu-2 overrides it
    records[2].markedBy = 'Assistant';

    const shard = packSectionMonthAttendance({
      sectionId: 'cls-9a',
      month: '2026-12',
      records,
      sectionMeta,
    });

    assert.equal(shard.v, 2);
    assert.equal(shard.c, 'cls-9a');
    assert.equal(shard.m, '2026-12');
    assert.equal(shard.by['1']?.[0], 'Admin User');
    assert.equal(shard.r['stu-1'][0], 'P');
    assert.equal(shard.r['stu-1'][4], 'L');
    assert.equal(shard.r['stu-2'][0], 'A');
    assert.equal(shard.r['stu-2'][17], 'E');
    assert.equal(shard.ov?.['stu-2:1']?.[0], 'Assistant');
    assert.equal(shard.n?.['stu-1:5'], 'Bus delayed');

    const unpacked = unpackSectionMonthAttendance({ instituteId: 'inst-1', shard });
    assert.equal(unpacked.length, 5);

    const lateRec = unpacked.find((r) => r.studentId === 'stu-1' && r.date === '2026-12-05');
    assert.equal(lateRec?.status, 'late');
    assert.equal(lateRec?.markedBy, 'Teacher Khan');
    assert.equal(lateRec?.note, 'Bus delayed');

    const absentRec = unpacked.find((r) => r.studentId === 'stu-2' && r.date === '2026-12-01');
    assert.equal(absentRec?.markedBy, 'Assistant');

    const excRec = unpacked.find((r) => r.studentId === 'stu-2' && r.date === '2026-12-18');
    assert.equal(excRec?.status, 'excused');
    assert.equal(excRec?.markedBy, 'Admin User');
    assert.equal(excRec?.note, 'Sports event');

    // Verify single-date edge slicing returns strictly the requested day
    const sliced = sliceSectionShardForDate(shard, '2026-12-05');
    assert.ok(sliced);
    assert.deepEqual(Object.keys(sliced.by), ['5']);
    const slicedUnpacked = unpackSectionMonthAttendance({ instituteId: 'inst-1', shard: sliced! });
    assert.equal(slicedUnpacked.length, 1);
    assert.equal(slicedUnpacked[0].studentId, 'stu-1');
    assert.equal(slicedUnpacked[0].status, 'late');
  });

  test('packs and unpacks teacher monthly attendance & leave requests cleanly', () => {
    const tRecs: TeacherAttendanceRecord[] = [
      {
        id: 'tatt-t1-2026-12-03',
        instituteId: 'inst-1',
        teacherId: 'tch-1',
        date: '2026-12-03',
        status: 'present',
        checkInTime: '07:50 AM',
        note: 'Early',
      },
      {
        id: 'tatt-t2-2026-12-03',
        instituteId: 'inst-1',
        teacherId: 'tch-2',
        date: '2026-12-03',
        status: 'leave',
      },
    ];

    const tShard = packTeacherMonthAttendance('2026-12', tRecs);
    const tUnpacked = unpackTeacherMonthAttendance({ instituteId: 'inst-1', shard: tShard });
    assert.equal(tUnpacked.length, 2);
    assert.equal(tUnpacked.find((t) => t.teacherId === 'tch-1')?.checkInTime, '07:50 AM');
    assert.equal(tUnpacked.find((t) => t.teacherId === 'tch-2')?.status, 'leave');

    const leaves: LeaveRequest[] = [
      {
        id: 'lv-1',
        instituteId: 'inst-1',
        requesterRole: 'student',
        studentId: 'stu-1',
        applicantName: 'Ali',
        category: 'sick',
        startDate: '2026-12-10',
        endDate: '2026-12-11',
        reason: 'Fever',
        status: 'approved',
        reviewedBy: 'Admin',
        reviewedAt: '2026-12-10',
        createdAt: '2026-12-10',
      },
    ];
    const lShard = packLeaveMonthRecords('2026-12', leaves);
    const lUnpacked = unpackLeaveMonthRecords('inst-1', lShard);
    assert.equal(lUnpacked.length, 1);
    assert.equal(lUnpacked[0].applicantName, 'Ali');
    assert.equal(lUnpacked[0].status, 'approved');
  });

  test('tracks sectionHistory across promotions and resolves sections per month', () => {
    const baseStudent: StudentRecord = {
      id: 'stu-9',
      instituteId: 'inst-1',
      admissionNo: 'ADM-0009',
      fullName: 'Sara Tariq',
      classId: 'cls-8a',
      section: 'A',
      rollNo: '01',
      guardianName: 'Tariq',
      guardianEmail: '',
      guardianPhone: '03001234567',
      bloodGroup: 'O+',
      dob: '2012-03-04',
      address: '',
      status: 'active',
    };

    const nextHistory = appendStudentSectionHistory({
      existingHistory: baseStudent.sectionHistory,
      previousClassId: 'cls-8a',
      nextClassId: 'cls-9a',
      transferDate: '2026-11-20',
    });

    const promotedStudent: StudentRecord = {
      ...baseStudent,
      classId: 'cls-9a',
      sectionHistory: nextHistory,
    };

    const novSections = resolveStudentSectionIdsForMonth(promotedStudent, '2026-11');
    assert.deepEqual(novSections.sort(), ['cls-8a', 'cls-9a']);

    const decSections = resolveStudentSectionIdsForMonth(promotedStudent, '2026-12');
    assert.deepEqual(decSections, ['cls-9a']);

    const octSections = resolveStudentSectionIdsForMonth(promotedStudent, '2026-10');
    assert.ok(octSections.includes('cls-8a'));
  });
});

describe('Partitioned disk store sync & on-demand query', () => {
  test('syncs only dirty shards, merges uncached historical months safely, and queries by date/month', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'edunex-att-shards-'));
    const prevStoreDir = process.env.STORE_DIR;
    const prevDisableR2 = process.env.DISABLE_R2;
    process.env.STORE_DIR = tmpDir;
    process.env.DISABLE_R2 = 'true';

    try {
      const classes: ClassSection[] = [
        {
          id: 'cls-10a',
          instituteId: 'inst-test',
          name: 'Class 10 - A',
          gradeLevel: 'Class 10',
          section: 'A',
          classTeacherId: '',
          room: '201',
          subjects: [],
          academicYear: '2026–2027',
        },
        {
          id: 'cls-10b',
          instituteId: 'inst-test',
          name: 'Class 10 - B',
          gradeLevel: 'Class 10',
          section: 'B',
          classTeacherId: '',
          room: '202',
          subjects: [],
          academicYear: '2026–2027',
        },
      ];

      const initialAttendance: AttendanceRecord[] = [
        {
          id: 'att-s1-2026-08-10',
          instituteId: 'inst-test',
          studentId: 'stu-1',
          classId: 'cls-10a',
          date: '2026-08-10',
          status: 'present',
          markedBy: 'Admin',
          updatedAt: '2026-08-10T08:00:00Z',
        },
        {
          id: 'att-s2-2026-12-21',
          instituteId: 'inst-test',
          studentId: 'stu-2',
          classId: 'cls-10b',
          date: '2026-12-21',
          status: 'absent',
          markedBy: 'Admin',
          note: 'Medical',
          updatedAt: '2026-12-21T08:00:00Z',
        },
      ];

      const index1 = await syncPartitionedAttendanceShards({
        instituteId: 'inst-test',
        nextBucket: {
          attendance: initialAttendance,
          teacherAttendance: [],
          leaveRequests: [],
          classes,
        },
        useR2: false,
      });

      assert.deepEqual(index1.sectionMonths['cls-10a'], ['2026-08']);
      assert.deepEqual(index1.sectionMonths['cls-10b'], ['2026-12']);

      // Simulate snapshot with ONLY 2026-12 loaded in RAM (2026-08 uncached), then add another student to 2026-08!
      await syncPartitionedAttendanceShards({
        instituteId: 'inst-test',
        prevBucket: {
          attendance: [initialAttendance[1]],
          teacherAttendance: [],
          leaveRequests: [],
          classes,
        },
        nextBucket: {
          attendance: [
            initialAttendance[1],
            {
              id: 'att-s3-2026-08-10',
              instituteId: 'inst-test',
              studentId: 'stu-3',
              classId: 'cls-10a',
              date: '2026-08-10',
              status: 'late',
              markedBy: 'Teacher',
              updatedAt: '2026-08-10T08:30:00Z',
            },
          ],
          teacherAttendance: [],
          leaveRequests: [],
          classes,
        },
        useR2: false,
      });

      // Verify both stu-1 (previously on disk) and stu-3 (newly added) exist in 2026-08 shard
      const augQuery = await queryAttendanceOnDemand({
        instituteId: 'inst-test',
        month: '2026-08',
        date: '2026-08-10',
      });

      assert.equal(augQuery.source, 'local-partitioned');
      assert.equal(augQuery.attendance.length, 2);
      assert.equal(augQuery.attendance.find((r) => r.studentId === 'stu-1')?.status, 'present');
      assert.equal(augQuery.attendance.find((r) => r.studentId === 'stu-3')?.status, 'late');

      const summaryAug = buildMonthlySummaryShard('2026-08', augQuery.attendance);
      assert.deepEqual(summaryAug.d['cls-10a']['10'], [1, 1, 0, 0]);
    } finally {
      if (prevStoreDir !== undefined) process.env.STORE_DIR = prevStoreDir;
      else delete process.env.STORE_DIR;
      if (prevDisableR2 !== undefined) process.env.DISABLE_R2 = prevDisableR2;
      else delete process.env.DISABLE_R2;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
