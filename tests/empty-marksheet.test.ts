import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBatchGradesFromDetectedReview,
  buildMarksheetScopeOptions,
  buildSectionBreakdownLines,
  formatSubjectSectionBadge,
  normalizeDetectedMarksheet,
  resolveMarksheetScope,
} from '../src/utils/emptyMarksheet';
import type { ClassSection, GradeRecord, StudentRecord, SubjectRecord } from '../src/types/school';

const classes: ClassSection[] = [
  {
    id: 'cls-10a',
    instituteId: 'inst-1',
    name: 'Class 10 - Section A',
    gradeLevel: 'Class 10',
    section: 'A',
    classTeacherId: 'tch-1',
    room: '101',
    subjects: ['Mathematics', 'English', 'Physics'],
    academicYear: '2026',
  },
  {
    id: 'cls-10b',
    instituteId: 'inst-1',
    name: 'Class 10 - Section B',
    gradeLevel: 'Class 10',
    section: 'B',
    classTeacherId: 'tch-2',
    room: '102',
    subjects: ['Mathematics', 'English', 'Biology'],
    academicYear: '2026',
  },
];

const subjectsCatalog: SubjectRecord[] = [
  {
    id: 'sub-math',
    instituteId: 'inst-1',
    code: 'MATH-10',
    name: 'Mathematics',
    gradeLevel: 'Class 10',
    department: 'Science',
    description: '',
    credits: 4,
    weeklyPeriods: 5,
    passingScore: 40,
    maxScore: 50,
    teacherIds: [],
    classIds: ['cls-10a', 'cls-10b'],
    status: 'active',
    createdAt: '2026-01-01T00:00:00Z',
  },
];

const students: StudentRecord[] = [
  {
    id: 'stu-a1',
    instituteId: 'inst-1',
    admissionNo: 'ADM-01',
    fullName: 'Amina Tariq',
    classId: 'cls-10a',
    section: 'A',
    rollNo: '01',
    guardianName: 'Tariq',
    guardianEmail: '',
    guardianPhone: '03001111111',
    bloodGroup: 'O+',
    dob: '2010-01-01',
    address: '',
    status: 'active',
  },
  {
    id: 'stu-b1',
    instituteId: 'inst-1',
    admissionNo: 'ADM-02',
    fullName: 'Bilal Ahmed',
    classId: 'cls-10b',
    section: 'B',
    rollNo: '01',
    guardianName: 'Ahmed',
    guardianEmail: '',
    guardianPhone: '03002222222',
    bloodGroup: 'A+',
    dob: '2010-02-02',
    address: '',
    status: 'active',
  },
];

describe('emptyMarksheet scoping and section breakdown', () => {
  it('builds class and section dropdown scope options without free-text classes', () => {
    const { classOptions, sectionOptions } = buildMarksheetScopeOptions(classes);
    assert.equal(classOptions.length, 1);
    assert.equal(classOptions[0].value, 'class:Class 10');
    assert.match(classOptions[0].label, /All 2 Sections/);
    assert.equal(sectionOptions.length, 2);
  });

  it('detects differing subjects across sections and builds breakdown labels', () => {
    const scope = resolveMarksheetScope({
      scopeValue: 'class:Class 10',
      classes,
      students,
      subjects: subjectsCatalog,
    });
    assert.ok(scope);
    assert.equal(scope.subjectsDifferAcrossSections, true);
    assert.equal(scope.allSubjects.length, 4);

    const math = scope.allSubjects.find((s) => s.subject === 'Mathematics')!;
    const physics = scope.allSubjects.find((s) => s.subject === 'Physics')!;
    const biology = scope.allSubjects.find((s) => s.subject === 'Biology')!;

    assert.equal(math.defaultMaxScore, 50);
    assert.equal(math.isSharedByAllSections, true);
    assert.equal(formatSubjectSectionBadge(math, 2), 'All sections');
    assert.equal(formatSubjectSectionBadge(physics, 2), 'Sec A only');
    assert.equal(formatSubjectSectionBadge(biology, 2), 'Sec B only');

    const breakdown = buildSectionBreakdownLines(scope.sectionBreakdowns, [
      'Mathematics',
      'Physics',
      'Biology',
    ]);
    assert.deepEqual(breakdown[0].subjects, ['Mathematics', 'Physics']);
    assert.deepEqual(breakdown[1].subjects, ['Mathematics', 'Biology']);
  });

  it('aligns AI-detected marks with students by roll+section, flags N/A and invalid scores, and builds batch grades', () => {
    const scope = resolveMarksheetScope({
      scopeValue: 'class:Class 10',
      classes,
      students,
      subjects: subjectsCatalog,
    })!;
    const infoMap = new Map(scope.allSubjects.map((s) => [s.key, s]));

    const normalized = normalizeDetectedMarksheet({
      payload: {
        detectedTitle: 'Monthly Test',
        detectedMaxMarksBySubject: { Mathematics: 50, Physics: 40, Biology: 40 },
        rows: [
          {
            rollNo: '1',
            section: 'A',
            studentName: 'Amina Tariq',
            marks: [
              { subject: 'Mathematics', rawText: '46', score: 46, maxScore: 50, confidence: 'high', status: 'numeric' },
              { subject: 'Physics', rawText: '45', score: 45, maxScore: 40, confidence: 'medium', status: 'numeric' },
            ],
          },
          {
            rollNo: '01',
            section: 'B',
            studentName: 'Bilal Ahmed',
            marks: [
              { subject: 'Mathematics', rawText: 'A', score: null, maxScore: 50, confidence: 'high', status: 'absent' },
              { subject: 'Biology', rawText: '3?', score: null, maxScore: 40, confidence: 'low', status: 'unclear' },
            ],
          },
        ],
      },
      students: scope.students,
      classes,
      subjects: ['Mathematics', 'Physics', 'Biology'],
      currentMaxMarksBySubject: { mathematics: 50, physics: 40, biology: 40 },
      subjectSectionIdsByKey: infoMap,
    });

    assert.equal(normalized.matchedStudentsCount, 2);
    assert.equal(normalized.absentCount, 1);
    assert.equal(normalized.reviewCount, 2); // Physics > max (45 > 40) + Biology unclear

    const aminaRow = normalized.rows.find((r) => r.student.id === 'stu-a1')!;
    assert.equal(aminaRow.cells.biology.status, 'na');
    assert.equal(aminaRow.cells.physics.needsReview, true);

    const existingGrades: GradeRecord[] = [
      {
        id: 'grd-existing-math',
        instituteId: 'inst-1',
        studentId: 'stu-a1',
        classId: 'cls-10a',
        subject: 'Mathematics',
        assessmentName: 'Monthly Test',
        assessmentType: 'test',
        term: 'Term 3',
        score: 40,
        maxScore: 50,
        percentage: 80,
        letterGrade: 'B-',
        gpaPoints: 2.7,
        teacherId: 'tch-1',
        gradedAt: '2026-12-20',
      },
    ];

    const batch = buildBatchGradesFromDetectedReview({
      rows: normalized.rows,
      subjects: ['Mathematics', 'Physics', 'Biology'],
      maxMarksBySubject: normalized.appliedMaxMarksBySubject,
      existingGrades,
      title: 'Monthly Test',
      assessmentType: 'test',
      term: 'Term 3',
      testDate: '2026-12-21',
    });

    assert.equal(batch.entries.length, 1); // Only Amina Math is valid (Physics > 40 and Biology '3?' skipped!)
    assert.equal(batch.skippedInvalid, 2);
    assert.equal(batch.entries[0].id, 'grd-existing-math');
    assert.equal(batch.entries[0].score, 46);
  });
});
