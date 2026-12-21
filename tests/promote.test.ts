import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  advanceAcademicYear,
  getClassYearLabel,
  planPromoteClasses,
  planPromoteSections,
  planPromoteStudents,
  suggestNextClassLabel,
} from '../src/utils/promote.ts';
import type { ClassSection, StudentRecord } from '../src/types/school.ts';

function makeSection(overrides: Partial<ClassSection> & Pick<ClassSection, 'id' | 'gradeLevel' | 'section'>): ClassSection {
  return {
    instituteId: 'inst-1',
    name: `${overrides.gradeLevel} - ${overrides.section}`,
    classTeacherId: '',
    room: '101',
    subjects: ['Urdu', 'English'],
    academicYear: '2026–2027',
    ...overrides,
  };
}

function makeStudent(overrides: Partial<StudentRecord> & Pick<StudentRecord, 'id' | 'fullName' | 'classId' | 'section' | 'rollNo'>): StudentRecord {
  return {
    instituteId: 'inst-1',
    admissionNo: `ADM-${overrides.id}`,
    guardianName: 'Parent',
    guardianEmail: '',
    guardianPhone: '03001234567',
    bloodGroup: 'Not Set',
    dob: '2012-01-01',
    address: '',
    status: 'active',
    ...overrides,
  };
}

describe('Class Year helpers', () => {
  test('advances academic year ranges and single years cleanly', () => {
    assert.equal(advanceAcademicYear('2026–2027'), '2027–2028');
    assert.equal(advanceAcademicYear('2026-2027'), '2027-2028');
    assert.equal(advanceAcademicYear('2026-27'), '2027-28');
    assert.equal(advanceAcademicYear('2026'), '2027');
  });

  test('summarizes distinct years across sections of a class', () => {
    assert.equal(
      getClassYearLabel([
        { academicYear: '2026–2027' },
        { academicYear: '2026–2027' },
        { academicYear: '2027–2028' },
      ]),
      '2026–2027, 2027–2028'
    );
  });

  test('suggests next numbered class or catalog neighbor', () => {
    assert.equal(suggestNextClassLabel('Class 5', ['Class 4', 'Class 5', 'Class 6']), 'Class 6');
    assert.equal(suggestNextClassLabel('Class 10', ['Class 9', 'Class 10']), 'Class 11');
  });
});

describe('Bulk promotion planner', () => {
  test('bulk promotes students into target section with collision-free sequential rolls', () => {
    const classes = [
      makeSection({ id: 'c5a', gradeLevel: 'Class 5', section: 'A' }),
      makeSection({ id: 'c6a', gradeLevel: 'Class 6', section: 'A' }),
    ];
    const students = [
      makeStudent({ id: 's1', fullName: 'Ali', classId: 'c5a', section: 'A', rollNo: '02' }),
      makeStudent({ id: 's2', fullName: 'Sara', classId: 'c5a', section: 'A', rollNo: '01' }),
      makeStudent({ id: 's3', fullName: 'Zain', classId: 'c6a', section: 'A', rollNo: '01' }),
    ];

    const plan = planPromoteStudents({
      students,
      classes,
      studentIds: ['s1', 's2', 's3'], // s3 already in c6a -> skipped
      targetClassId: 'c6a',
      targetYear: '2027–2028',
    });

    assert.equal(plan.movedCount, 2);
    assert.equal(plan.firstRollNo, '02');
    assert.equal(plan.lastRollNo, '03');
    assert.equal(plan.batchItems[0].type, 'UPSERT_CLASS');
    assert.equal(plan.batchItems[0].payloadData.academicYear, '2027–2028');
    // Sara (roll 01) goes before Ali (roll 02)
    assert.equal(plan.batchItems[1].payloadData.id, 's2');
    assert.equal(plan.batchItems[1].payloadData.rollNo, '02');
    assert.equal(plan.batchItems[2].payloadData.id, 's1');
    assert.equal(plan.batchItems[2].payloadData.rollNo, '03');
  });

  test('bulk moves sections to a new class and year and updates student section label on rename', () => {
    const classes = [
      makeSection({ id: 'c5a', gradeLevel: 'Class 5', section: 'A' }),
    ];
    const students = [
      makeStudent({ id: 's1', fullName: 'Ali', classId: 'c5a', section: 'A', rollNo: '01' }),
    ];
    const plan = planPromoteSections({
      classes,
      students,
      classCatalog: ['Class 5'],
      sectionIds: ['c5a'],
      mode: 'move-section',
      targetGradeLevel: 'Class 6',
      newSectionName: 'Morning',
      targetYear: '2027–2028',
    });

    assert.equal(plan.movedSections, 1);
    assert.equal(plan.movedStudents, 1);
    assert.equal(plan.batchItems[0].type, 'UPDATE_INSTITUTE');
    assert.deepEqual(plan.batchItems[0].payloadData.classCatalog, ['Class 5', 'Class 6']);
    assert.equal(plan.batchItems[1].type, 'UPSERT_CLASS');
    assert.equal(plan.batchItems[1].payloadData.name, 'Class 6 - Morning');
    assert.equal(plan.batchItems[2].type, 'UPSERT_STUDENT');
    assert.equal(plan.batchItems[2].payloadData.section, 'Morning');
  });

  test('merges multiple source sections into one target section cleanly', () => {
    const classes = [
      makeSection({ id: 'c5a', gradeLevel: 'Class 5', section: 'A' }),
      makeSection({ id: 'c5b', gradeLevel: 'Class 5', section: 'B' }),
      makeSection({ id: 'c6a', gradeLevel: 'Class 6', section: 'A' }),
    ];
    const students = [
      makeStudent({ id: 's1', fullName: 'Ali', classId: 'c5a', section: 'A', rollNo: '01' }),
      makeStudent({ id: 's2', fullName: 'Hina', classId: 'c5b', section: 'B', rollNo: '01' }),
    ];
    const plan = planPromoteSections({
      classes,
      students,
      sectionIds: ['c5a', 'c5b'],
      mode: 'merge-into-section',
      targetClassId: 'c6a',
    });
    assert.equal(plan.movedSections, 2);
    assert.equal(plan.movedStudents, 2);
    assert.equal(plan.batchItems.length, 2);
  });

  test('bulk promotes chained classes safely without id collisions', () => {
    const classes = [
      makeSection({ id: 'c1a', gradeLevel: 'Class 1', section: 'A' }),
      makeSection({ id: 'c2a', gradeLevel: 'Class 2', section: 'A' }),
    ];
    const students = [
      makeStudent({ id: 's1', fullName: 'A', classId: 'c1a', section: 'A', rollNo: '01' }),
      makeStudent({ id: 's2', fullName: 'B', classId: 'c2a', section: 'A', rollNo: '01' }),
    ];
    const plan = planPromoteClasses({
      classCatalog: ['Class 1', 'Class 2'],
      classes,
      students,
      sourceGradeLevels: ['Class 1', 'Class 2'],
      targetMap: { 'Class 1': 'Class 2', 'Class 2': 'Class 3' },
      targetYear: '2027–2028',
    });

    assert.equal(plan.promotedClasses, 2);
    assert.equal(plan.movedSections, 2);
    assert.equal(plan.affectedStudents, 2);
    const c1Mut = plan.batchItems.find((b) => b.payloadData.id === 'c1a');
    const c2Mut = plan.batchItems.find((b) => b.payloadData.id === 'c2a');
    assert.equal(c1Mut?.payloadData.gradeLevel, 'Class 2');
    assert.equal(c2Mut?.payloadData.gradeLevel, 'Class 3');
  });
});
