import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PDF_DESIGN,
  resolveEffectivePdfDesign,
  sanitizePdfDesignSettings,
} from '../src/types/pdfTheme';
import {
  buildDynamicTableConfig,
  getPdfSortLabel,
  sortPdfRows,
} from '../src/utils/pdfSorting';

test('sortPdfRows sorts by natural numeric roll number with blanks last', () => {
  const rows = [
    { roll: '10', name: 'Zain', score: 70 },
    { roll: '', name: 'Blank', score: 99 },
    { roll: '2', name: 'Bilal', score: 85 },
    { roll: '01', name: 'Ayaan', score: 80 },
    { roll: '12', name: 'Hina', score: 95 },
  ];

  const sorted = sortPdfRows(rows, 'roll', {
    getRoll: (r) => r.roll,
    getScore: (r) => r.score,
    getName: (r) => r.name,
  });

  assert.deepEqual(
    sorted.map((r) => r.name),
    ['Ayaan', 'Bilal', 'Zain', 'Hina', 'Blank']
  );
});

test('sortPdfRows sorts by rank descending with eligibility and tie-breakers', () => {
  const rows = [
    { roll: '03', name: 'C', score: 88, eligible: true },
    { roll: '01', name: 'A', score: 95, eligible: false },
    { roll: '02', name: 'B', score: 88, eligible: true },
    { roll: '04', name: 'D', score: 92, eligible: true },
    { roll: '05', name: 'E', score: 60, eligible: true },
  ];

  const sorted = sortPdfRows(rows, 'rank', {
    getRoll: (r) => r.roll,
    getScore: (r) => r.score,
    getName: (r) => r.name,
    isEligibleForRank: (r) => r.eligible,
  });

  assert.deepEqual(
    sorted.map((r) => r.name),
    ['D', 'B', 'C', 'E', 'A']
  );
});

test('sortPdfRows sorts by student name alphabetically A-Z', () => {
  const rows = [
    { roll: '02', name: 'Zara' },
    { roll: '01', name: 'Ayaan' },
    { roll: '03', name: 'Hamza' },
  ];

  const sorted = sortPdfRows(rows, 'name', {
    getRoll: (r) => r.roll,
    getName: (r) => r.name,
  });

  assert.deepEqual(
    sorted.map((r) => r.name),
    ['Ayaan', 'Hamza', 'Zara']
  );
});

test('getPdfSortLabel returns readable labels', () => {
  assert.equal(getPdfSortLabel('roll'), 'Roll Number');
  assert.equal(getPdfSortLabel('rank'), 'Rank / Merit');
  assert.equal(getPdfSortLabel('name'), 'Name (A–Z)');
});

test('buildDynamicTableConfig filters columns and rows in lockstep and maps visible indices', () => {
  const config = buildDynamicTableConfig(
    [
      { key: 'roll', label: 'Roll', visible: false, halign: 'center' },
      { key: 'student', label: 'Student', visible: true },
      { key: 'grade', label: 'Grade', visible: false, halign: 'center' },
      { key: 'status', label: 'Status', visible: true, halign: 'center', fontStyle: 'bold' },
    ],
    [
      { roll: '01', student: 'Ayaan', grade: 'A+', status: 'PASS' },
      { roll: '02', student: 'Sara', grade: 'F', status: 'FAIL' },
    ]
  );

  assert.deepEqual(config.head, [['Student', 'Status']]);
  assert.deepEqual(config.body, [
    ['Ayaan', 'PASS'],
    ['Sara', 'FAIL'],
  ]);
  assert.equal(config.visibleIndexByKey.student, 0);
  assert.equal(config.visibleIndexByKey.status, 1);
  assert.equal(config.visibleIndexByKey.roll, undefined);
  assert.deepEqual(config.columnStyles[1], { halign: 'center', fontStyle: 'bold' });
});

test('buildDynamicTableConfig falls back to the first column when every column is hidden', () => {
  const config = buildDynamicTableConfig(
    [
      { key: 'student', label: 'Student', visible: false },
      { key: 'score', label: 'Score', visible: false },
    ],
    [{ student: 'Ayaan', score: '92%' }]
  );

  assert.deepEqual(config.head, [['Student']]);
  assert.deepEqual(config.body, [['Ayaan']]);
  assert.equal(config.visibleIndexByKey.student, 0);
});

test('sanitizePdfDesignSettings and resolveEffectivePdfDesign preserve sort and toggles in Standard and Pro', () => {
  const sanitized = sanitizePdfDesignSettings({
    mode: 'standard',
    studentSortBy: 'rank',
    showHeaderSubtitle: false,
    showHeaderMeta: false,
    showSummaryCards: false,
    showFooterText: false,
    showStudentPhoto: false,
    showRollColumn: false,
    showAdmissionNoColumn: false,
    showClassColumn: false,
    showGuardianColumn: false,
    showPhoneColumn: false,
    showBloodGroupColumn: false,
    showSubjectScores: false,
    showGradeColumn: false,
    showGpaColumn: false,
    showStandingColumn: false,
    showRemarksColumn: false,
    showSignatures: false,
    showPageNumbers: false,
    showHeaderDate: false,
    // Pro-only toggles must stay disabled in Standard mode
    showStudentPositions: true,
    highlightFailedRed: true,
  });

  const std = resolveEffectivePdfDesign(sanitized);
  assert.equal(std.mode, 'standard');
  assert.equal(std.studentSortBy, 'rank');
  assert.equal(std.showHeaderSubtitle, false);
  assert.equal(std.showHeaderMeta, false);
  assert.equal(std.showSummaryCards, false);
  assert.equal(std.showFooterText, false);
  assert.equal(std.showStudentPhoto, false);
  assert.equal(std.showRollColumn, false);
  assert.equal(std.showAdmissionNoColumn, false);
  assert.equal(std.showClassColumn, false);
  assert.equal(std.showGuardianColumn, false);
  assert.equal(std.showPhoneColumn, false);
  assert.equal(std.showBloodGroupColumn, false);
  assert.equal(std.showSubjectScores, false);
  assert.equal(std.showGradeColumn, false);
  assert.equal(std.showGpaColumn, false);
  assert.equal(std.showStandingColumn, false);
  assert.equal(std.showRemarksColumn, false);
  assert.equal(std.showSignatures, false);
  assert.equal(std.showPageNumbers, false);
  assert.equal(std.showHeaderDate, false);
  assert.equal(std.showStudentPositions, false);
  assert.equal(std.highlightFailedRed, false);

  const pro = resolveEffectivePdfDesign({ ...sanitized, mode: 'pro' });
  assert.equal(pro.mode, 'pro');
  assert.equal(pro.studentSortBy, 'rank');
  assert.equal(pro.showStudentPositions, true);
  assert.equal(pro.highlightFailedRed, true);
  assert.equal(pro.showSummaryCards, false);
  assert.equal(pro.showRemarksColumn, false);

  const invalidSort = sanitizePdfDesignSettings({
    studentSortBy: 'invalid' as unknown as typeof DEFAULT_PDF_DESIGN.studentSortBy,
  });
  assert.equal(invalidSort.studentSortBy, 'roll');
});
