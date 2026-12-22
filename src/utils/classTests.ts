import type {
  AssessmentType,
  ClassSection,
  ClassTest,
  ClassTestSubject,
  GradeRecord,
  SeenReceipt,
  StudentRecord,
} from '../types/school';
import { computeLetterAndGpa } from './grading';
import { sortStudentsByRollNo } from './rollNo';

export type ResolvedClassTestStatus = 'pending' | 'partial' | 'conducted';

export interface ResolvedTestSubjectSummary {
  subject: string;
  maxScore: number;
  gradedCount: number;
  averagePct: number;
  highestScore: number | null;
}

export interface ResolvedTestStudentRow {
  student: StudentRecord;
  obtained: number;
  maxMarks: number;
  percentage: number;
  letterGrade: string;
  gpaPoints: number;
  passed: boolean;
  gradedSubjectsCount: number;
  subjectScores: Record<string, { score: number; maxScore: number; gradeId: string }>;
  remarks: string;
}

export interface ResolvedClassTest {
  id: string;
  isLegacy: boolean;
  classId: string;
  className: string;
  gradeLevel: string;
  title: string;
  assessmentType: AssessmentType;
  term: string;
  testDate: string;
  subjects: ClassTestSubject[];
  totalMaxMarks: number;
  passingScore: number;
  notes?: string;
  testStatus: ResolvedClassTestStatus;
  gradedStudentsCount: number;
  totalStudents: number;
  totalEntriesCount: number;
  averagePct: number;
  passRate: number;
  highestStudent: {
    studentId: string;
    fullName: string;
    rollNo: string;
    obtained: number;
    maxMarks: number;
    percentage: number;
  } | null;
  subjectSummaries: ResolvedTestSubjectSummary[];
  studentRows: ResolvedTestStudentRow[];
  seenBy?: Record<string, SeenReceipt>;
  updatedAt: string;
}

function makeTitleKey(classId: string, title: string): string {
  return `${classId}::${title.trim().toLowerCase()}`;
}

export function resolveSavedClassTests(params: {
  classTests?: ClassTest[];
  grades: GradeRecord[];
  classes: ClassSection[];
  students: StudentRecord[];
  passingScore?: number;
}): ResolvedClassTest[] {
  const {
    classTests = [],
    grades,
    classes,
    students,
    passingScore: defaultPassingScore = 60,
  } = params;

  const classMap = new Map<string, ClassSection>();
  for (const cls of classes) {
    classMap.set(cls.id, cls);
  }

  const studentsByClass = new Map<string, StudentRecord[]>();
  const studentById = new Map<string, StudentRecord>();
  for (const stu of students) {
    studentById.set(stu.id, stu);
    const list = studentsByClass.get(stu.classId) || [];
    list.push(stu);
    studentsByClass.set(stu.classId, list);
  }
  for (const [clsId, list] of studentsByClass.entries()) {
    studentsByClass.set(clsId, [...list].sort(sortStudentsByRollNo));
  }

  // Count how many explicit ClassTests share the exact same (classId, titleLower)
  const explicitKeyCounts = new Map<string, number>();
  for (const ct of classTests) {
    const key = makeTitleKey(ct.classId, ct.title);
    explicitKeyCounts.set(key, (explicitKeyCounts.get(key) || 0) + 1);
  }

  interface SeedTest {
    id: string;
    isLegacy: boolean;
    classId: string;
    title: string;
    assessmentType: AssessmentType;
    term: string;
    testDate: string;
    subjects: ClassTestSubject[];
    passingScore: number;
    notes?: string;
    status?: 'scheduled' | 'conducted';
    seenBy?: Record<string, SeenReceipt>;
    updatedAt: string;
    filterByTerm: boolean;
  }

  const seeds: SeedTest[] = classTests.map((ct) => {
    const key = makeTitleKey(ct.classId, ct.title);
    const duplicateTitleInClass = (explicitKeyCounts.get(key) || 0) > 1;
    const subjects = (ct.subjects || [])
      .map((s) => ({
        subject: s.subject.trim(),
        maxScore: Math.max(1, Number(s.maxScore) || 100),
      }))
      .filter((s) => Boolean(s.subject));
    return {
      id: ct.id,
      isLegacy: false,
      classId: ct.classId,
      title: ct.title.trim(),
      assessmentType: ct.assessmentType || 'test',
      term: ct.term || 'Term 3',
      testDate: ct.testDate || ct.createdAt?.slice(0, 10) || new Date().toISOString().slice(0, 10),
      subjects,
      passingScore: Math.max(1, Math.min(100, Number(ct.passingScore || defaultPassingScore))),
      notes: ct.notes,
      status: ct.status,
      seenBy: ct.seenBy,
      updatedAt: ct.updatedAt || ct.createdAt || ct.testDate || '',
      filterByTerm: duplicateTitleInClass,
    };
  });

  // Group legacy GradeRecord tests that do not have an explicit ClassTest record yet
  const legacyBuckets = new Map<string, GradeRecord[]>();
  for (const g of grades) {
    if (!g.classId || !g.assessmentName?.trim()) continue;
    const key = makeTitleKey(g.classId, g.assessmentName);
    if (explicitKeyCounts.has(key)) continue;
    const list = legacyBuckets.get(key) || [];
    list.push(g);
    legacyBuckets.set(key, list);
  }

  for (const [key, bucket] of legacyBuckets.entries()) {
    const sorted = [...bucket].sort((a, b) => (b.gradedAt || '').localeCompare(a.gradedAt || ''));
    const latest = sorted[0];
    const subjectMap = new Map<string, ClassTestSubject>();
    for (const g of bucket) {
      const subName = (g.subject || '').trim();
      if (!subName) continue;
      const subKey = subName.toLowerCase();
      if (!subjectMap.has(subKey)) {
        subjectMap.set(subKey, {
          subject: subName,
          maxScore: Math.max(1, Number(g.maxScore) || 100),
        });
      }
    }
    const subjects = Array.from(subjectMap.values());
    if (subjects.length === 0) continue;

    seeds.push({
      id: `legacy::${key}`,
      isLegacy: true,
      classId: latest.classId,
      title: latest.assessmentName.trim(),
      assessmentType: latest.assessmentType || 'test',
      term: latest.term || 'Term 3',
      testDate: latest.gradedAt || new Date().toISOString().slice(0, 10),
      subjects,
      passingScore: defaultPassingScore,
      notes: undefined,
      status: 'conducted',
      updatedAt: latest.gradedAt || '',
      filterByTerm: false,
    });
  }

  const resolved: ResolvedClassTest[] = seeds.map((seed) => {
    const cls = classMap.get(seed.classId);
    const titleLower = seed.title.toLowerCase();

    const matchingGrades = grades.filter(
      (g) =>
        g.classId === seed.classId &&
        g.assessmentName.trim().toLowerCase() === titleLower &&
        (!seed.filterByTerm || g.term === seed.term)
    );

    // Ensure subjects reflect both planned subjects and any extra graded subjects
    const mergedSubjects: ClassTestSubject[] = [...seed.subjects];
    const seenSubLower = new Set(mergedSubjects.map((s) => s.subject.toLowerCase()));
    for (const g of matchingGrades) {
      const subTrim = (g.subject || '').trim();
      if (subTrim && !seenSubLower.has(subTrim.toLowerCase())) {
        seenSubLower.add(subTrim.toLowerCase());
        mergedSubjects.push({
          subject: subTrim,
          maxScore: Math.max(1, Number(g.maxScore) || 100),
        });
      }
    }

    const totalMaxMarks = mergedSubjects.reduce(
      (sum, item) => sum + Math.max(1, Number(item.maxScore) || 100),
      0
    );

    const sectionStudents = [...(studentsByClass.get(seed.classId) || [])];
    const sectionStudentIds = new Set(sectionStudents.map((s) => s.id));
    // Include any graded student still in bundle even if shifted
    for (const g of matchingGrades) {
      if (!sectionStudentIds.has(g.studentId)) {
        const orphanStu = studentById.get(g.studentId);
        if (orphanStu) {
          sectionStudents.push(orphanStu);
          sectionStudentIds.add(orphanStu.id);
        }
      }
    }
    sectionStudents.sort(sortStudentsByRollNo);

    const gradesByStudent = new Map<string, GradeRecord[]>();
    for (const g of matchingGrades) {
      const arr = gradesByStudent.get(g.studentId) || [];
      arr.push(g);
      gradesByStudent.set(g.studentId, arr);
    }

    const studentRows: ResolvedTestStudentRow[] = [];
    let highestStudent: ResolvedClassTest['highestStudent'] = null;

    for (const stu of sectionStudents) {
      const stuGrades = gradesByStudent.get(stu.id) || [];
      if (stuGrades.length === 0) continue;

      const subjectScores: Record<string, { score: number; maxScore: number; gradeId: string }> = {};
      let obtained = 0;
      let maxMarks = 0;
      let remarkText = '';

      for (const g of stuGrades) {
        const key = g.subject.trim().toLowerCase();
        subjectScores[key] = {
          score: Number(g.score || 0),
          maxScore: Math.max(1, Number(g.maxScore || 100)),
          gradeId: g.id,
        };
        obtained += Number(g.score || 0);
        maxMarks += Math.max(1, Number(g.maxScore || 100));
        if (!remarkText && g.remarks?.trim()) {
          remarkText = g.remarks.trim();
        }
      }

      const comp = computeLetterAndGpa(obtained, Math.max(1, maxMarks));
      const passed = comp.percentage >= seed.passingScore;

      studentRows.push({
        student: stu,
        obtained,
        maxMarks,
        percentage: comp.percentage,
        letterGrade: comp.letterGrade,
        gpaPoints: comp.gpaPoints,
        passed,
        gradedSubjectsCount: Object.keys(subjectScores).length,
        subjectScores,
        remarks: remarkText,
      });

      if (
        !highestStudent ||
        comp.percentage > highestStudent.percentage ||
        (comp.percentage === highestStudent.percentage && obtained > highestStudent.obtained)
      ) {
        highestStudent = {
          studentId: stu.id,
          fullName: stu.fullName,
          rollNo: stu.rollNo,
          obtained,
          maxMarks,
          percentage: comp.percentage,
        };
      }
    }

    // Sort leaderboard highest percentage first, then rollNo ascending
    studentRows.sort((a, b) => {
      if (b.percentage !== a.percentage) return b.percentage - a.percentage;
      if (b.obtained !== a.obtained) return b.obtained - a.obtained;
      return sortStudentsByRollNo(a.student, b.student);
    });

    const gradedStudentsCount = studentRows.length;
    const enrolledTotal = (studentsByClass.get(seed.classId) || []).length;
    const averagePct =
      gradedStudentsCount > 0
        ? Math.round(
            (studentRows.reduce((sum, r) => sum + r.percentage, 0) / gradedStudentsCount) * 10
          ) / 10
        : 0;
    const passCount = studentRows.filter((r) => r.passed).length;
    const passRate =
      gradedStudentsCount > 0 ? Math.round((passCount / gradedStudentsCount) * 100) : 0;

    let testStatus: ResolvedClassTestStatus = 'pending';
    if (gradedStudentsCount === 0) {
      testStatus = 'pending';
    } else if (enrolledTotal > 0 && gradedStudentsCount < enrolledTotal) {
      testStatus = 'partial';
    } else {
      testStatus = 'conducted';
    }

    const subjectSummaries: ResolvedTestSubjectSummary[] = mergedSubjects.map((cfg) => {
      const subKey = cfg.subject.toLowerCase();
      const subGrades = matchingGrades.filter(
        (g) => g.subject.trim().toLowerCase() === subKey
      );
      if (subGrades.length === 0) {
        return {
          subject: cfg.subject,
          maxScore: cfg.maxScore,
          gradedCount: 0,
          averagePct: 0,
          highestScore: null,
        };
      }
      const avgPct =
        Math.round(
          (subGrades.reduce((sum, g) => sum + Number(g.percentage || 0), 0) / subGrades.length) *
            10
        ) / 10;
      const highestScore = Math.max(...subGrades.map((g) => Number(g.score || 0)));
      return {
        subject: cfg.subject,
        maxScore: cfg.maxScore,
        gradedCount: subGrades.length,
        averagePct: avgPct,
        highestScore,
      };
    });

    return {
      id: seed.id,
      isLegacy: seed.isLegacy,
      classId: seed.classId,
      className: cls?.name || 'Class Section',
      gradeLevel: cls?.gradeLevel || '',
      title: seed.title,
      assessmentType: seed.assessmentType,
      term: seed.term,
      testDate: seed.testDate,
      subjects: mergedSubjects,
      totalMaxMarks,
      passingScore: seed.passingScore,
      notes: seed.notes,
      testStatus,
      gradedStudentsCount,
      totalStudents: enrolledTotal,
      totalEntriesCount: matchingGrades.length,
      averagePct,
      passRate,
      highestStudent,
      subjectSummaries,
      studentRows,
      ...(seed.seenBy ? { seenBy: seed.seenBy } : {}),
      updatedAt: seed.updatedAt,
    };
  });

  return resolved.sort((a, b) => {
    const byDate = (b.testDate || '').localeCompare(a.testDate || '');
    if (byDate !== 0) return byDate;
    return (b.updatedAt || '').localeCompare(a.updatedAt || '');
  });
}

export interface InitialTestFormState {
  editingClassTestId: string | null;
  classId: string;
  gradeLevel: string;
  title: string;
  assessmentType: AssessmentType;
  term: string;
  testDate: string;
  passingScore: number;
  notes: string;
  subjects: ClassTestSubject[];
  scores: Record<string, string>;
  remarks: Record<string, string>;
  existingGradeIds: Record<string, string>;
}

export function buildInitialTestFormState(params: {
  test: ResolvedClassTest;
  grades: GradeRecord[];
}): InitialTestFormState {
  const { test, grades } = params;
  const titleLower = test.title.trim().toLowerCase();
  const matchingGrades = grades.filter(
    (g) => g.classId === test.classId && g.assessmentName.trim().toLowerCase() === titleLower
  );

  const scores: Record<string, string> = {};
  const remarks: Record<string, string> = {};
  const existingGradeIds: Record<string, string> = {};

  for (const g of matchingGrades) {
    const key = `${g.studentId}::${g.subject.trim().toLowerCase()}`;
    scores[key] = String(g.score);
    existingGradeIds[key] = g.id;
    if (g.remarks?.trim() && !remarks[g.studentId]) {
      remarks[g.studentId] = g.remarks.trim();
    }
  }

  return {
    editingClassTestId: test.isLegacy ? null : test.id,
    classId: test.classId,
    gradeLevel: test.gradeLevel,
    title: test.title,
    assessmentType: test.assessmentType,
    term: test.term,
    testDate: test.testDate,
    passingScore: test.passingScore,
    notes: test.notes || '',
    subjects: test.subjects.map((s) => ({ ...s })),
    scores,
    remarks,
    existingGradeIds,
  };
}

export function buildBatchGradesFromTestForm(params: {
  students: StudentRecord[];
  subjects: ClassTestSubject[];
  scores: Record<string, string>;
  remarks: Record<string, string>;
  existingGradeIds?: Record<string, string>;
  title: string;
  assessmentType: AssessmentType;
  term: string;
  testDate: string;
}): Array<Partial<GradeRecord>> {
  const {
    students,
    subjects,
    scores,
    remarks,
    existingGradeIds = {},
    title,
    assessmentType,
    term,
    testDate,
  } = params;

  const trimmedTitle = title.trim();
  if (!trimmedTitle) return [];

  const entries: Array<Partial<GradeRecord>> = [];
  for (const stu of students) {
    const remark = (remarks[stu.id] || '').trim();
    for (const cfg of subjects) {
      const subName = cfg.subject.trim();
      if (!subName) continue;
      const key = `${stu.id}::${subName.toLowerCase()}`;
      const rawVal = scores[key];
      if (rawVal === undefined || rawVal.trim() === '') continue;
      const maxScore = Math.max(1, Number(cfg.maxScore) || 100);
      const numeric = Math.max(0, Math.min(maxScore, Number(rawVal)));
      if (Number.isNaN(numeric)) continue;

      const existingId = existingGradeIds[key];
      entries.push({
        ...(existingId ? { id: existingId } : {}),
        studentId: stu.id,
        classId: stu.classId,
        subject: subName,
        assessmentName: trimmedTitle,
        assessmentType,
        term,
        score: numeric,
        maxScore,
        remarks: remark,
        gradedAt: testDate,
      });
    }
  }
  return entries;
}
