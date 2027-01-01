import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  AUTO_SYNC_ERROR_COOLDOWN_MS,
  AUTO_SYNC_INTERVAL_MS,
  evaluateAutoSyncDue,
  formatTimeRemainingShort,
  getNextAutoSyncRemainingMs,
  getOldestPendingTimestampMs,
} from '../src/utils/autoSync';
import {
  buildBatchGradesFromTestForm,
  buildInitialTestFormState,
  resolveSavedClassTests,
} from '../src/utils/classTests';
import type {
  ClassSection,
  ClassTest,
  GradeRecord,
  PendingSyncMutation,
  StudentRecord,
} from '../src/types/school';

describe('autoSync wall-clock scheduling', () => {
  it('triggers on reconnect when changes are pending', () => {
    const decision = evaluateAutoSyncDue({
      isOnline: true,
      hasSession: true,
      isSyncing: false,
      pendingCount: 2,
      nowMs: 1_000_000,
      lastSyncAtMs: 995_000,
      oldestPendingQueuedAtMs: 990_000,
      lastFailedAtMs: null,
      reconnectedOnline: true,
      intervalMs: AUTO_SYNC_INTERVAL_MS,
    });
    assert.equal(decision.shouldSync, true);
    assert.equal(decision.reason, 'reconnect');
  });

  it('uses a 3-minute interval and triggers once oldest pending item reaches 3 minutes', () => {
    assert.equal(AUTO_SYNC_INTERVAL_MS, 3 * 60 * 1000);
    const now = 1_000_000;
    const fourMinutesAgo = now - (AUTO_SYNC_INTERVAL_MS + 60_000);
    const decision = evaluateAutoSyncDue({
      isOnline: true,
      hasSession: true,
      isSyncing: false,
      pendingCount: 1,
      nowMs: now,
      lastSyncAtMs: now - 30_000,
      oldestPendingQueuedAtMs: fourMinutesAgo,
      lastFailedAtMs: null,
    });
    assert.equal(decision.shouldSync, true);
    assert.equal(decision.reason, 'pending_age');
  });

  it('waits during error cooldown to avoid retry storms', () => {
    const now = 1_000_000;
    const decision = evaluateAutoSyncDue({
      isOnline: true,
      hasSession: true,
      isSyncing: false,
      pendingCount: 1,
      nowMs: now,
      lastSyncAtMs: now - 400_000,
      oldestPendingQueuedAtMs: now - 400_000,
      lastFailedAtMs: now - 10_000,
      errorCooldownMs: AUTO_SYNC_ERROR_COOLDOWN_MS,
    });
    assert.equal(decision.shouldSync, false);
    assert.equal(decision.reason, null);
  });

  it('syncs immediately on app_open and push_received even inside interval and error cooldown', () => {
    const now = 1_000_000;
    const appOpenDecision = evaluateAutoSyncDue({
      isOnline: true,
      hasSession: true,
      isSyncing: false,
      pendingCount: 0,
      nowMs: now,
      lastSyncAtMs: now - 5_000,
      lastFailedAtMs: now - 2_000,
      immediateTrigger: 'app_open',
    });
    assert.equal(appOpenDecision.shouldSync, true);
    assert.equal(appOpenDecision.reason, 'app_open');

    const pushDecision = evaluateAutoSyncDue({
      isOnline: true,
      hasSession: true,
      isSyncing: false,
      pendingCount: 0,
      nowMs: now,
      lastSyncAtMs: now - 1_000,
      lastFailedAtMs: now - 500,
      immediateTrigger: 'push_received',
    });
    assert.equal(pushDecision.shouldSync, true);
    assert.equal(pushDecision.reason, 'push_received');
  });

  it('does not trigger immediate sync while offline or already syncing, and resets next-sync timer cleanly', () => {
    const now = 1_000_000;
    const offlinePush = evaluateAutoSyncDue({
      isOnline: false,
      hasSession: true,
      isSyncing: false,
      pendingCount: 0,
      nowMs: now,
      lastSyncAtMs: now - 1_000,
      immediateTrigger: 'push_received',
    });
    assert.equal(offlinePush.shouldSync, false);

    // Before sync reset (2m elapsed of 3m -> 1m left)
    assert.equal(getNextAutoSyncRemainingMs(now - 120_000, now), 60_000);
    // Immediately after app_open or push sync completes (lastSyncAtMs = now -> full 3m countdown)
    assert.equal(getNextAutoSyncRemainingMs(now, now), AUTO_SYNC_INTERVAL_MS);
    assert.equal(formatTimeRemainingShort(getNextAutoSyncRemainingMs(now, now)), '3m');
  });

  it('extracts oldest pending timestamp and formats remaining durations cleanly', () => {
    const queue = [
      { queuedAt: '2026-12-21T08:05:00.000Z' },
      { queuedAt: '2026-12-21T08:01:00.000Z' },
    ] as PendingSyncMutation[];
    const oldest = getOldestPendingTimestampMs(queue);
    assert.equal(oldest, Date.parse('2026-12-21T08:01:00.000Z'));
    assert.equal(formatTimeRemainingShort(125_000), '2m 5s');
    assert.equal(formatTimeRemainingShort(15_000), '15s');
  });

  it('keeps newly queued pending changes queued until 3 minutes have passed since last sync', () => {
    const lastSync = 1_000_000;
    const queuedAt = lastSync + 15_000;

    // 1 second before 3-minute mark: still pending, should NOT sync yet
    const beforeDue = evaluateAutoSyncDue({
      isOnline: true,
      hasSession: true,
      isSyncing: false,
      pendingCount: 3,
      nowMs: lastSync + AUTO_SYNC_INTERVAL_MS - 1_000,
      lastSyncAtMs: lastSync,
      oldestPendingQueuedAtMs: queuedAt,
    });
    assert.equal(beforeDue.shouldSync, false);
    assert.equal(beforeDue.reason, null);

    // At exact 3 minutes from last sync: triggers interval sync
    const atDue = evaluateAutoSyncDue({
      isOnline: true,
      hasSession: true,
      isSyncing: false,
      pendingCount: 3,
      nowMs: lastSync + AUTO_SYNC_INTERVAL_MS,
      lastSyncAtMs: lastSync,
      oldestPendingQueuedAtMs: queuedAt,
    });
    assert.equal(atDue.shouldSync, true);
    assert.equal(atDue.reason, 'interval');
  });
});

describe('classTests lifecycle and marks resolution', () => {
  const classes: ClassSection[] = [
    {
      id: 'cls-10a',
      instituteId: 'inst-1',
      name: 'Grade 10 - Section A',
      gradeLevel: 'Grade 10',
      section: 'A',
      classTeacherId: 'tch-1',
      room: '101',
      subjects: ['Physics', 'Mathematics'],
      academicYear: '2026',
    },
  ];

  const students: StudentRecord[] = [
    {
      id: 'stu-1',
      instituteId: 'inst-1',
      admissionNo: 'ADM-2026-001',
      fullName: 'Amina Tariq',
      classId: 'cls-10a',
      section: 'A',
      rollNo: '01',
      guardianName: 'Tariq Mahmood',
      guardianEmail: 'tariq@example.com',
      guardianPhone: '03001111111',
      bloodGroup: 'O+',
      dob: '2010-01-01',
      address: 'Lahore',
      status: 'active',
    },
    {
      id: 'stu-2',
      instituteId: 'inst-1',
      admissionNo: 'ADM-2026-002',
      fullName: 'Bilal Ahmed',
      classId: 'cls-10a',
      section: 'A',
      rollNo: '02',
      guardianName: 'Ahmed Khan',
      guardianEmail: 'ahmed@example.com',
      guardianPhone: '03002222222',
      bloodGroup: 'A+',
      dob: '2010-02-02',
      address: 'Lahore',
      status: 'active',
    },
  ];

  it('resolves scheduled pending test with 0 marks, partial test, conducted test, and legacy grade-only test', () => {
    const classTests: ClassTest[] = [
      {
        id: 'tst-pending',
        instituteId: 'inst-1',
        classId: 'cls-10a',
        title: 'Pending Weekly Quiz',
        assessmentType: 'quiz',
        term: 'Term 3',
        testDate: '2026-12-22',
        subjects: [
          { subject: 'Physics', maxScore: 50 },
          { subject: 'Mathematics', maxScore: 50 },
        ],
        passingScore: 60,
        status: 'scheduled',
        createdAt: '2026-12-21T08:00:00Z',
        updatedAt: '2026-12-21T08:00:00Z',
      },
      {
        id: 'tst-partial',
        instituteId: 'inst-1',
        classId: 'cls-10a',
        title: 'Partial Mid Test',
        assessmentType: 'test',
        term: 'Term 3',
        testDate: '2026-12-21',
        subjects: [{ subject: 'Physics', maxScore: 100 }],
        passingScore: 60,
        status: 'conducted',
        createdAt: '2026-12-21T07:00:00Z',
        updatedAt: '2026-12-21T07:00:00Z',
      },
    ];

    const grades: GradeRecord[] = [
      {
        id: 'grd-partial-1',
        instituteId: 'inst-1',
        studentId: 'stu-1',
        classId: 'cls-10a',
        subject: 'Physics',
        assessmentName: 'Partial Mid Test',
        assessmentType: 'test',
        term: 'Term 3',
        score: 88,
        maxScore: 100,
        percentage: 88,
        letterGrade: 'B+',
        gpaPoints: 3.3,
        teacherId: 'tch-1',
        remarks: 'Good start',
        gradedAt: '2026-12-21',
      },
      {
        id: 'grd-legacy-1',
        instituteId: 'inst-1',
        studentId: 'stu-1',
        classId: 'cls-10a',
        subject: 'Mathematics',
        assessmentName: 'Legacy November Test',
        assessmentType: 'test',
        term: 'Term 3',
        score: 45,
        maxScore: 50,
        percentage: 90,
        letterGrade: 'A-',
        gpaPoints: 3.7,
        teacherId: 'tch-1',
        gradedAt: '2026-11-20',
      },
      {
        id: 'grd-legacy-2',
        instituteId: 'inst-1',
        studentId: 'stu-2',
        classId: 'cls-10a',
        subject: 'Mathematics',
        assessmentName: 'Legacy November Test',
        assessmentType: 'test',
        term: 'Term 3',
        score: 25,
        maxScore: 50,
        percentage: 50,
        letterGrade: 'F',
        gpaPoints: 0,
        teacherId: 'tch-1',
        gradedAt: '2026-11-20',
      },
    ];

    const resolved = resolveSavedClassTests({
      classTests,
      grades,
      classes,
      students,
    });

    assert.equal(resolved.length, 3);
    const pending = resolved.find((t) => t.id === 'tst-pending')!;
    assert.equal(pending.testStatus, 'pending');
    assert.equal(pending.totalMaxMarks, 100);
    assert.equal(pending.gradedStudentsCount, 0);

    const partial = resolved.find((t) => t.id === 'tst-partial')!;
    assert.equal(partial.testStatus, 'partial');
    assert.equal(partial.gradedStudentsCount, 1);
    assert.equal(partial.totalStudents, 2);
    assert.equal(partial.averagePct, 88);

    const legacy = resolved.find((t) => t.title === 'Legacy November Test')!;
    assert.equal(legacy.isLegacy, true);
    assert.equal(legacy.testStatus, 'conducted');
    assert.equal(legacy.passRate, 50);
    assert.equal(legacy.highestStudent?.studentId, 'stu-1');
    assert.equal(legacy.studentRows[0].student.id, 'stu-1');

    // Verify form hydration preserves existing grade IDs when conducting/editing
    const formState = buildInitialTestFormState({ test: partial, grades });
    assert.equal(formState.existingGradeIds['stu-1::physics'], 'grd-partial-1');
    assert.equal(formState.scores['stu-1::physics'], '88');

    formState.scores['stu-2::physics'] = '76';
    const entries = buildBatchGradesFromTestForm({
      students,
      subjects: formState.subjects,
      scores: formState.scores,
      remarks: formState.remarks,
      existingGradeIds: formState.existingGradeIds,
      title: formState.title,
      assessmentType: formState.assessmentType,
      term: formState.term,
      testDate: formState.testDate,
    });

    assert.equal(entries.length, 2);
    const e1 = entries.find((e) => e.studentId === 'stu-1')!;
    const e2 = entries.find((e) => e.studentId === 'stu-2')!;
    assert.equal(e1.id, 'grd-partial-1');
    assert.equal(e2.id, undefined);
    assert.equal(e2.score, 76);
  });
});
