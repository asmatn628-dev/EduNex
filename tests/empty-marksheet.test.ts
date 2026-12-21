import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBatchGradesFromDetectedReview,
  buildMarksheetGroupRowSlots,
  buildMarksheetMetaLine,
  buildMarksheetScopeOptions,
  buildMarksheetSubjectGroups,
  buildMarksheetSubtitle,
  buildSectionBreakdownLines,
  clampMarksheetFontSize,
  computeMarksheetBottomPositions,
  computeMarksheetFontScale,
  computeMarksheetVerticalLayout,
  DEFAULT_MARKSHEET_VISIBILITY,
  formatSubjectSectionBadge,
  getSectionExtraBlankCount,
  MARKSHEET_FONT_SIZE_DEFAULT,
  MARKSHEET_FONT_SIZE_MAX,
  MARKSHEET_FONT_SIZE_MIN,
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

  it('orders shared subjects first, prevents grade-level Biology leaking into Engineering, and groups sections with zero N/A columns', () => {
    const fscClasses: ClassSection[] = [
      {
        id: 'cls-med',
        instituteId: 'inst-1',
        name: 'FSc Part 1 - Medical',
        gradeLevel: 'FSc Part 1',
        section: 'Medical',
        classTeacherId: 'tch-1',
        room: '201',
        subjects: ['Biology', 'English', 'Urdu', 'Physics', 'Chemistry', 'Islamiat', 'Pak Studies'],
        academicYear: '2026',
      },
      {
        id: 'cls-eng',
        instituteId: 'inst-1',
        name: 'FSc Part 1 - Engineering',
        gradeLevel: 'FSc Part 1',
        section: 'Engineering',
        classTeacherId: 'tch-2',
        room: '202',
        subjects: ['Mathematics', 'English', 'Urdu', 'Physics', 'Chemistry', 'Islamiat', 'Pak Studies'],
        academicYear: '2026',
      },
      {
        id: 'cls-ics',
        instituteId: 'inst-1',
        name: 'FSc Part 1 - ICS',
        gradeLevel: 'FSc Part 1',
        section: 'ICS',
        classTeacherId: 'tch-3',
        room: '203',
        subjects: ['English', 'Urdu', 'Physics', 'Chemistry', 'Islamiat', 'Pak Studies'],
        academicYear: '2026',
      },
    ];

    // Catalog record for Biology has gradeLevel="FSc Part 1" and empty classIds — MUST NOT leak into Engineering!
    const fscCatalog: SubjectRecord[] = [
      {
        id: 'sub-bio',
        instituteId: 'inst-1',
        code: 'BIO-11',
        name: 'Biology',
        gradeLevel: 'FSc Part 1',
        department: 'Science',
        description: '',
        credits: 4,
        weeklyPeriods: 5,
        passingScore: 40,
        maxScore: 85,
        teacherIds: [],
        classIds: [],
        status: 'active',
        createdAt: '2026-01-01T00:00:00Z',
      },
    ];

    const fscStudents: StudentRecord[] = [
      { ...students[0], id: 'stu-m1', classId: 'cls-med', section: 'Medical' },
      { ...students[1], id: 'stu-e1', classId: 'cls-eng', section: 'Engineering' },
      { ...students[0], id: 'stu-i1', classId: 'cls-ics', section: 'ICS' },
    ];

    const scope = resolveMarksheetScope({
      scopeValue: 'class:FSc Part 1',
      classes: fscClasses,
      students: fscStudents,
      subjects: fscCatalog,
    })!;

    // 1. Biology MUST NOT appear in Engineering or ICS
    const medBreakdown = scope.sectionBreakdowns.find((b) => b.classId === 'cls-med')!;
    const engBreakdown = scope.sectionBreakdowns.find((b) => b.classId === 'cls-eng')!;
    const icsBreakdown = scope.sectionBreakdowns.find((b) => b.classId === 'cls-ics')!;
    assert.ok(medBreakdown.subjects.includes('Biology'));
    assert.ok(!engBreakdown.subjects.includes('Biology'));
    assert.ok(!icsBreakdown.subjects.includes('Biology'));

    // 2. Shared subjects MUST appear FIRST, section-specific (Mathematics from Engineering, Biology from Medical) at the LAST positions
    const allNames = scope.allSubjects.map((s) => s.subject);
    assert.deepEqual(allNames.slice(-2), ['Mathematics', 'Biology']);
    assert.equal(medBreakdown.subjects[medBreakdown.subjects.length - 1], 'Biology');
    assert.equal(engBreakdown.subjects[engBreakdown.subjects.length - 1], 'Mathematics');

    // 3. Subject groups isolate Medical (7), Engineering (7), and ICS (6) with zero N/A columns
    const groups = buildMarksheetSubjectGroups({
      scope,
      selectedSubjects: allNames,
    });
    assert.equal(groups.length, 3);
    const medGrp = groups.find((g) => g.sections[0].id === 'cls-med')!;
    const engGrp = groups.find((g) => g.sections[0].id === 'cls-eng')!;
    const icsGrp = groups.find((g) => g.sections[0].id === 'cls-ics')!;
    assert.equal(medGrp.subjects.length, 7);
    assert.equal(engGrp.subjects.length, 7);
    assert.equal(icsGrp.subjects.length, 6);
    assert.ok(!engGrp.subjects.includes('Biology'));
    assert.ok(!medGrp.subjects.includes('Mathematics'));
  });

  it('adds per-section empty blank rows immediately after each section with clamping and fallback', () => {
    assert.equal(
      getSectionExtraBlankCount({
        classId: 'cls-10a',
        defaultExtraBlankRows: 2,
        extraBlankRowsBySection: { 'cls-10a': 0 },
      }),
      0
    );
    assert.equal(
      getSectionExtraBlankCount({
        classId: 'cls-10b',
        defaultExtraBlankRows: 2,
        extraBlankRowsBySection: { 'cls-10a': 0 },
      }),
      2
    );
    assert.equal(
      getSectionExtraBlankCount({
        classId: 'cls-10a',
        defaultExtraBlankRows: 2,
        extraBlankRowsBySection: { 'cls-10a': 99 },
      }),
      15
    );
    assert.equal(
      getSectionExtraBlankCount({
        classId: 'cls-10a',
        defaultExtraBlankRows: 2,
        extraBlankRowsBySection: { 'cls-10a': -4 },
      }),
      0
    );

    const slots = buildMarksheetGroupRowSlots({
      sections: classes,
      students,
      defaultExtraBlankRows: 2,
      extraBlankRowsBySection: {
        'cls-10a': 1,
        'cls-10b': 3,
      },
    });

    // Expected order: Sec A student, 1 Sec A blank row, Sec B student, 3 Sec B blank rows
    assert.equal(slots.length, 6);
    assert.deepEqual(
      slots.map((s) => ({
        studentId: s.student?.id ?? null,
        sectionLabel: s.sectionLabel,
        isBlankExtra: s.isBlankExtra,
      })),
      [
        { studentId: 'stu-a1', sectionLabel: 'A', isBlankExtra: false },
        { studentId: null, sectionLabel: 'A', isBlankExtra: true },
        { studentId: 'stu-b1', sectionLabel: 'B', isBlankExtra: false },
        { studentId: null, sectionLabel: 'B', isBlankExtra: true },
        { studentId: null, sectionLabel: 'B', isBlankExtra: true },
        { studentId: null, sectionLabel: 'B', isBlankExtra: true },
      ]
    );
  });

  it('exposes all PDF element visibility defaults including institute logo', () => {
    assert.equal(DEFAULT_MARKSHEET_VISIBILITY.includeLogo, true);
    assert.equal(DEFAULT_MARKSHEET_VISIBILITY.includeAdmissionNo, false);
    assert.equal(DEFAULT_MARKSHEET_VISIBILITY.includeTotalColumn, true);
    assert.equal(DEFAULT_MARKSHEET_VISIBILITY.includeRemarksColumn, true);
    assert.equal(DEFAULT_MARKSHEET_VISIBILITY.includeSubjectBreakdown, true);
    assert.equal(DEFAULT_MARKSHEET_VISIBILITY.includeDate, true);
    assert.equal(DEFAULT_MARKSHEET_VISIBILITY.includePageNumbers, true);
    assert.equal(DEFAULT_MARKSHEET_VISIBILITY.includeSummaryCards, true);
    assert.equal(DEFAULT_MARKSHEET_VISIBILITY.includeNote, true);
    assert.equal(DEFAULT_MARKSHEET_VISIBILITY.includeInvigilatorSignature, true);
    assert.equal(DEFAULT_MARKSHEET_VISIBILITY.includePrincipalSignature, true);
  });

  it('never includes "Empty Mark Sheet" text in PDF metadata line and respects includeDate flag', () => {
    const blankMeta = buildMarksheetMetaLine({
      subjectCount: 7,
      studentCount: 28,
      maxMarksMode: 'blank',
    });
    const customMeta = buildMarksheetMetaLine({
      subjectCount: 6,
      studentCount: 24,
      maxMarksMode: 'custom',
      sumCustomMax: 500,
    });
    assert.doesNotMatch(blankMeta, /empty mark sheet/i);
    assert.doesNotMatch(customMeta, /empty mark sheet/i);
    assert.match(blankMeta, /7 Subject\(s\)/);
    assert.match(customMeta, /Full Marks: 500/);

    const withDate = buildMarksheetSubtitle({
      label: 'Class 10 - Section A',
      term: 'Term 3',
      assessmentType: 'midterm',
      testDate: '2026-12-21',
      includeDate: true,
    });
    const withoutDate = buildMarksheetSubtitle({
      label: 'Class 10 - Section A',
      term: 'Term 3',
      assessmentType: 'midterm',
      testDate: '2026-12-21',
      includeDate: false,
    });
    assert.match(withDate, /Date: 2026-12-21/);
    assert.doesNotMatch(withoutDate, /Date:/);
    assert.doesNotMatch(withoutDate, /2026-12-21/);
  });

  it('scales row heights within safe bounds and expands bottom reserve based on visible elements', () => {
    const full = computeMarksheetVerticalLayout({
      pageH: 595,
      startY: 110,
      rowCount: 30,
      subjectCount: 7,
      includeNote: true,
      includeInvigilatorSignature: true,
      includePrincipalSignature: true,
      hasFooter: true,
      sectionHeadingH: 24,
    });
    const bare = computeMarksheetVerticalLayout({
      pageH: 595,
      startY: 110,
      rowCount: 30,
      subjectCount: 7,
      includeNote: false,
      includeInvigilatorSignature: false,
      includePrincipalSignature: false,
      hasFooter: false,
      sectionHeadingH: 24,
    });

    assert.ok(full.autoRowH >= 16 && full.autoRowH <= 25);
    assert.ok(bare.autoRowH >= 16 && bare.autoRowH <= 25);
    assert.ok(full.bottomReserve > bare.bottomReserve);
    assert.equal(bare.noteBlockH, 0);
    assert.equal(bare.sigBlockH, 0);
  });

  it('enforces strictly non-overlapping vertical positions and requests a new page when table ends near bottom', () => {
    const pageH = 595;
    const fits = computeMarksheetBottomPositions({
      pageH,
      lastTableFinalY: 420,
      includeNote: true,
      includeInvigilatorSignature: true,
      includePrincipalSignature: true,
      hasFooter: true,
    });
    assert.equal(fits.needsNewPage, false);
    assert.ok(fits.noteY !== null && fits.sigLineY !== null && fits.sigLabelY !== null);
    assert.ok(420 < fits.noteY!);
    assert.ok(fits.noteY! < fits.sigLineY!);
    assert.ok(fits.sigLineY! < fits.sigLabelY!);
    assert.ok(fits.sigLabelY! < fits.footerLineY);
    assert.ok(fits.footerLineY < fits.footerTextY);
    assert.ok(fits.footerTextY < pageH);

    const overflow = computeMarksheetBottomPositions({
      pageH,
      lastTableFinalY: 540,
      includeNote: true,
      includeInvigilatorSignature: true,
      includePrincipalSignature: true,
      hasFooter: true,
    });
    assert.equal(overflow.needsNewPage, true);
    assert.ok(overflow.noteY !== null && overflow.sigLineY !== null && overflow.sigLabelY !== null);
    assert.ok(overflow.sigLabelY! < overflow.footerLineY);

    const none = computeMarksheetBottomPositions({
      pageH,
      lastTableFinalY: 540,
      includeNote: false,
      includeInvigilatorSignature: false,
      includePrincipalSignature: false,
      hasFooter: true,
    });
    assert.equal(none.needsNewPage, false);
    assert.equal(none.noteY, null);
    assert.equal(none.sigLineY, null);
  });

  it('clamps font sizes, computes proportional scales, and expands row height and note gap for larger fonts', () => {
    assert.equal(clampMarksheetFontSize(undefined), MARKSHEET_FONT_SIZE_DEFAULT);
    assert.equal(clampMarksheetFontSize(2), MARKSHEET_FONT_SIZE_MIN);
    assert.equal(clampMarksheetFontSize(25), MARKSHEET_FONT_SIZE_MAX);
    assert.equal(clampMarksheetFontSize(9.26), 9.5);

    const small = computeMarksheetFontScale(7);
    const large = computeMarksheetFontScale(12);
    assert.ok(large.bodyFontSize > small.bodyFontSize);
    assert.ok(large.headFontSize > small.headFontSize);
    assert.ok(large.uplineFontSize > small.uplineFontSize);
    assert.ok(large.sectionTitleFontSize > small.sectionTitleFontSize);
    assert.ok(large.breakdownFontSize > small.breakdownFontSize);
    assert.ok(large.noteFontSize > small.noteFontSize);

    const smallLayout = computeMarksheetVerticalLayout({
      pageH: 595,
      startY: 110,
      rowCount: 30,
      subjectCount: 7,
      includeNote: true,
      includeInvigilatorSignature: true,
      includePrincipalSignature: true,
      hasFooter: true,
      fontSize: 7,
    });
    const largeLayout = computeMarksheetVerticalLayout({
      pageH: 595,
      startY: 110,
      rowCount: 30,
      subjectCount: 7,
      includeNote: true,
      includeInvigilatorSignature: true,
      includePrincipalSignature: true,
      hasFooter: true,
      fontSize: 12,
    });
    assert.ok(largeLayout.autoRowH > smallLayout.autoRowH);
    assert.ok(largeLayout.headRow1H > smallLayout.headRow1H);
    assert.ok(largeLayout.headRow2H > smallLayout.headRow2H);
    assert.ok(largeLayout.noteBlockH > smallLayout.noteBlockH);

    const largeBottom = computeMarksheetBottomPositions({
      pageH: 595,
      lastTableFinalY: 420,
      includeNote: true,
      includeInvigilatorSignature: true,
      includePrincipalSignature: true,
      hasFooter: true,
      noteFontSize: large.noteFontSize,
    });
    assert.ok(largeBottom.noteY !== null && largeBottom.sigLineY !== null && largeBottom.sigLabelY !== null);
    assert.ok(420 < largeBottom.noteY!);
    assert.ok(largeBottom.noteY! < largeBottom.sigLineY!);
    assert.ok(largeBottom.sigLineY! < largeBottom.sigLabelY!);
    assert.ok(largeBottom.sigLabelY! < largeBottom.footerLineY);
  });
});
