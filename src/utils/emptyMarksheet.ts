import type {
  AssessmentType,
  ClassSection,
  GradeRecord,
  StudentRecord,
  SubjectRecord,
} from '../types/school';
import { getOrderedClassLabels } from './classLevels';
import { computeLetterAndGpa } from './grading';
import { sortStudentsByRollNo } from './rollNo';
import { getEffectiveSectionSubjects, normalizeSubjectList } from './sectionSubjects';

export type MarksheetScopeValue = `class:${string}` | `section:${string}`;
export type MarksheetMaxMarksMode = 'blank' | 'custom';
export type MarksheetClassLayout = 'combined' | 'separate_pages';

export interface MarksheetScopeOption {
  value: MarksheetScopeValue;
  kind: 'class' | 'section';
  label: string;
  gradeLevel: string;
  classIds: string[];
}

export interface MarksheetSectionBreakdown {
  classId: string;
  className: string;
  sectionLabel: string;
  gradeLevel: string;
  subjects: string[];
  studentCount: number;
}

export interface MarksheetSubjectInfo {
  subject: string;
  key: string;
  sectionIds: string[];
  sectionLabels: string[];
  isSharedByAllSections: boolean;
  defaultMaxScore: number;
}

export interface ResolvedMarksheetScope {
  value: MarksheetScopeValue;
  kind: 'class' | 'section';
  label: string;
  gradeLevel: string;
  sections: ClassSection[];
  students: StudentRecord[];
  allSubjects: MarksheetSubjectInfo[];
  sectionBreakdowns: MarksheetSectionBreakdown[];
  subjectsDifferAcrossSections: boolean;
}

export interface DetectedMarkCell {
  subject: string;
  rawText: string;
  score: number | null;
  maxScore: number | null;
  confidence: 'high' | 'medium' | 'low';
  status: 'numeric' | 'absent' | 'blank' | 'unclear';
}

export interface DetectedMarkRow {
  rollNo: string;
  studentName: string;
  studentId?: string;
  section?: string;
  marks: DetectedMarkCell[];
}

export interface DetectedMarksheetPayload {
  detectedTitle?: string;
  detectedMaxMarksBySubject?: Record<string, number | null>;
  rows: DetectedMarkRow[];
  notes?: string[];
}

export interface NormalizedDetectedCell {
  subject: string;
  rawText: string;
  scoreText: string;
  score: number | null;
  status: 'numeric' | 'absent' | 'blank' | 'unclear' | 'na';
  confidence: 'high' | 'medium' | 'low';
  needsReview: boolean;
  warning?: string;
}

export interface NormalizedDetectedStudentRow {
  student: StudentRecord;
  sectionLabel: string;
  matchedFromAi: boolean;
  matchMethod: 'id' | 'roll_section' | 'roll' | 'name' | 'unmatched';
  cells: Record<string, NormalizedDetectedCell>;
}

export interface NormalizedDetectedSheet {
  rows: NormalizedDetectedStudentRow[];
  unmatchedAiRows: DetectedMarkRow[];
  appliedMaxMarksBySubject: Record<string, number>;
  reviewCount: number;
  detectedNumericCount: number;
  absentCount: number;
  matchedStudentsCount: number;
}

export function buildMarksheetScopeOptions(
  classes: ReadonlyArray<ClassSection>,
  classCatalog?: ReadonlyArray<string>
): { classOptions: MarksheetScopeOption[]; sectionOptions: MarksheetScopeOption[] } {
  const orderedLabels = getOrderedClassLabels(classCatalog, classes);
  const classOptions: MarksheetScopeOption[] = [];

  for (const label of orderedLabels) {
    const matching = classes.filter(
      (c) => (c.gradeLevel || c.name || '').trim().toLowerCase() === label.trim().toLowerCase()
    );
    if (matching.length === 0) continue;
    classOptions.push({
      value: `class:${label}`,
      kind: 'class',
      label:
        matching.length > 1
          ? `${label} (All ${matching.length} Sections)`
          : `${label} (Full Class)`,
      gradeLevel: label,
      classIds: matching.map((c) => c.id),
    });
  }

  const sectionOptions: MarksheetScopeOption[] = [...classes]
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
    .map((c) => ({
      value: `section:${c.id}`,
      kind: 'section',
      label: c.name,
      gradeLevel: c.gradeLevel || c.name,
      classIds: [c.id],
    }));

  return { classOptions, sectionOptions };
}

export function getShortSectionLabel(cls: Pick<ClassSection, 'section' | 'name'>): string {
  const sec = (cls.section || '').trim();
  if (sec) return sec;
  const parts = cls.name.split(/[-–—]/);
  return parts.length > 1 ? parts[parts.length - 1].trim() : cls.name;
}

export function getSectionSubjectsWithCatalog(params: {
  cls: ClassSection;
  subjects?: ReadonlyArray<SubjectRecord>;
  extraSubjects?: ReadonlyArray<string>;
}): { names: string[]; defaultMaxByKey: Record<string, number> } {
  const { cls, subjects = [], extraSubjects = [] } = params;
  const defaultMaxByKey: Record<string, number> = {};
  const explicitCatalog: string[] = [];
  const gradeFallbackCatalog: string[] = [];

  for (const rec of subjects) {
    if (rec.status === 'archived') continue;
    const hasExplicitClassIds = Array.isArray(rec.classIds) && rec.classIds.length > 0;
    const linkedById = hasExplicitClassIds && rec.classIds.includes(cls.id);
    const linkedByGrade =
      !hasExplicitClassIds &&
      Boolean(rec.gradeLevel) &&
      rec.gradeLevel!.trim().toLowerCase() === (cls.gradeLevel || '').trim().toLowerCase();
    const key = rec.name.trim().toLowerCase();
    if (key && Number.isFinite(rec.maxScore) && rec.maxScore > 0) {
      defaultMaxByKey[key] = Math.round(rec.maxScore);
    }
    if (linkedById) {
      explicitCatalog.push(rec.name);
    } else if (linkedByGrade) {
      gradeFallbackCatalog.push(rec.name);
    }
  }

  // Strictly use subjects actually added to THIS section.
  // Only fall back to grade-level catalog subjects (with empty classIds) when the section has zero explicit subjects.
  const explicitSection = normalizeSubjectList(cls.subjects);
  const resolvedBase =
    explicitSection.length > 0 || explicitCatalog.length > 0
      ? [...explicitSection, ...explicitCatalog]
      : gradeFallbackCatalog.length > 0
      ? gradeFallbackCatalog
      : getEffectiveSectionSubjects(cls);

  const names = normalizeSubjectList([...resolvedBase, ...extraSubjects]);
  return { names, defaultMaxByKey };
}

export function resolveMarksheetScope(params: {
  scopeValue: MarksheetScopeValue;
  classes: ReadonlyArray<ClassSection>;
  students: ReadonlyArray<StudentRecord>;
  subjects?: ReadonlyArray<SubjectRecord>;
  extraSubjects?: ReadonlyArray<string>;
}): ResolvedMarksheetScope | null {
  const { scopeValue, classes, students, subjects = [], extraSubjects = [] } = params;
  let kind: 'class' | 'section' = 'section';
  let sections: ClassSection[] = [];
  let label = '';
  let gradeLevel = '';

  if (scopeValue.startsWith('class:')) {
    kind = 'class';
    gradeLevel = scopeValue.slice('class:'.length);
    sections = classes
      .filter(
        (c) =>
          (c.gradeLevel || c.name || '').trim().toLowerCase() === gradeLevel.trim().toLowerCase()
      )
      .sort((a, b) => getShortSectionLabel(a).localeCompare(getShortSectionLabel(b), undefined, { numeric: true }));
    label = gradeLevel;
  } else {
    kind = 'section';
    const classId = scopeValue.slice('section:'.length);
    const found = classes.find((c) => c.id === classId);
    if (!found) return null;
    sections = [found];
    gradeLevel = found.gradeLevel || found.name;
    label = found.name;
  }

  if (sections.length === 0) return null;

  const sectionIdsSet = new Set(sections.map((s) => s.id));
  const sectionById = new Map(sections.map((s) => [s.id, s]));

  const activeStudents = students
    .filter((s) => s.status !== 'inactive' && sectionIdsSet.has(s.classId))
    .sort((a, b) => {
      if (kind === 'class' && sections.length > 1) {
        const secA = getShortSectionLabel(sectionById.get(a.classId) || { section: a.section, name: '' });
        const secB = getShortSectionLabel(sectionById.get(b.classId) || { section: b.section, name: '' });
        const cmp = secA.localeCompare(secB, undefined, { numeric: true });
        if (cmp !== 0) return cmp;
      }
      return sortStudentsByRollNo(a, b);
    });

  const subjectMap = new Map<string, MarksheetSubjectInfo>();
  const sectionBreakdowns: MarksheetSectionBreakdown[] = [];

  for (const sec of sections) {
    const shortSec = getShortSectionLabel(sec);
    const { names, defaultMaxByKey } = getSectionSubjectsWithCatalog({
      cls: sec,
      subjects,
      extraSubjects,
    });
    const secStudentsCount = activeStudents.filter((s) => s.classId === sec.id).length;

    sectionBreakdowns.push({
      classId: sec.id,
      className: sec.name,
      sectionLabel: shortSec,
      gradeLevel: sec.gradeLevel || sec.name,
      subjects: names,
      studentCount: secStudentsCount,
    });

    for (const subName of names) {
      const key = subName.toLowerCase();
      const existing = subjectMap.get(key);
      if (existing) {
        if (!existing.sectionIds.includes(sec.id)) {
          existing.sectionIds.push(sec.id);
          existing.sectionLabels.push(shortSec);
        }
      } else {
        subjectMap.set(key, {
          subject: subName,
          key,
          sectionIds: [sec.id],
          sectionLabels: [shortSec],
          isSharedByAllSections: false,
          defaultMaxScore: defaultMaxByKey[key] || 100,
        });
      }
    }
  }

  // Sort subjects so shared subjects (taken by ALL sections) appear FIRST,
  // and section-specific subjects (e.g. Biology vs Math) appear at the LAST columns.
  const rawSubjects = Array.from(subjectMap.values()).map((item) => ({
    ...item,
    isSharedByAllSections: item.sectionIds.length === sections.length,
  }));
  const orderIndex = new Map(rawSubjects.map((s, idx) => [s.key, idx]));
  const allSubjects = [...rawSubjects].sort((a, b) => {
    if (a.isSharedByAllSections !== b.isSharedByAllSections) {
      return a.isSharedByAllSections ? -1 : 1;
    }
    if (a.sectionIds.length !== b.sectionIds.length) {
      return b.sectionIds.length - a.sectionIds.length;
    }
    return (orderIndex.get(a.key) ?? 0) - (orderIndex.get(b.key) ?? 0);
  });

  const sortedRankByKey = new Map(allSubjects.map((s, idx) => [s.key, idx]));
  const orderedBreakdowns = sectionBreakdowns.map((br) => ({
    ...br,
    subjects: [...br.subjects].sort(
      (a, b) =>
        (sortedRankByKey.get(a.trim().toLowerCase()) ?? 999) -
        (sortedRankByKey.get(b.trim().toLowerCase()) ?? 999)
    ),
  }));

  const subjectsDifferAcrossSections =
    sections.length > 1 && allSubjects.some((s) => !s.isSharedByAllSections);

  return {
    value: scopeValue,
    kind,
    label,
    gradeLevel,
    sections,
    students: activeStudents,
    allSubjects,
    sectionBreakdowns: orderedBreakdowns,
    subjectsDifferAcrossSections,
  };
}

export interface MarksheetSubjectGroup {
  key: string;
  sections: ClassSection[];
  sectionLabels: string[];
  label: string;
  subjects: string[];
  students: StudentRecord[];
}

/**
 * Groups sections that share the exact same selected subject list so each rendered
 * mark sheet table contains ONLY the subjects added to those sections (zero N/A columns),
 * with shared subjects ordered first and unique subjects at the last columns.
 */
export function buildMarksheetSubjectGroups(params: {
  scope: ResolvedMarksheetScope;
  selectedSubjects: ReadonlyArray<string>;
  customSubjectKeys?: ReadonlyArray<string>;
  forceSeparatePerSection?: boolean;
}): MarksheetSubjectGroup[] {
  const {
    scope,
    selectedSubjects,
    customSubjectKeys = [],
    forceSeparatePerSection = false,
  } = params;

  const customSet = new Set(customSubjectKeys.map((k) => k.trim().toLowerCase()));
  const infoByKey = new Map(scope.allSubjects.map((s) => [s.key, s]));

  const orderedSelected = [...selectedSubjects].sort((a, b) => {
    const infoA = infoByKey.get(a.trim().toLowerCase());
    const infoB = infoByKey.get(b.trim().toLowerCase());
    const sharedA = infoA?.isSharedByAllSections ?? customSet.has(a.trim().toLowerCase());
    const sharedB = infoB?.isSharedByAllSections ?? customSet.has(b.trim().toLowerCase());
    if (sharedA !== sharedB) return sharedA ? -1 : 1;
    const countA = infoA?.sectionIds.length ?? scope.sections.length;
    const countB = infoB?.sectionIds.length ?? scope.sections.length;
    if (countA !== countB) return countB - countA;
    return 0;
  });

  if (scope.sections.length <= 1) {
    const sec = scope.sections[0];
    const secSubs = sec
      ? orderedSelected.filter((sub) =>
          isSubjectOfferedInSection({
            subject: sub,
            classId: sec.id,
            subjectInfoByKey: infoByKey,
            isCustomSubject: customSet.has(sub.trim().toLowerCase()),
          })
        )
      : orderedSelected;
    return [
      {
        key: sec?.id || 'single',
        sections: scope.sections,
        sectionLabels: scope.sections.map((s) => getShortSectionLabel(s)),
        label: scope.label,
        subjects: secSubs.length > 0 ? secSubs : orderedSelected,
        students: scope.students,
      },
    ];
  }

  if (forceSeparatePerSection) {
    return scope.sections.map((sec) => {
      const secSubs = orderedSelected.filter((sub) =>
        isSubjectOfferedInSection({
          subject: sub,
          classId: sec.id,
          subjectInfoByKey: infoByKey,
          isCustomSubject: customSet.has(sub.trim().toLowerCase()),
        })
      );
      const secStudents = scope.students.filter((st) => st.classId === sec.id);
      return {
        key: sec.id,
        sections: [sec],
        sectionLabels: [getShortSectionLabel(sec)],
        label: sec.name,
        subjects: secSubs,
        students: secStudents,
      };
    });
  }

  // Group sections with identical selected subjects to eliminate all N/A columns
  const groupMap = new Map<string, { sections: ClassSection[]; subjects: string[] }>();
  for (const sec of scope.sections) {
    const secSubs = orderedSelected.filter((sub) =>
      isSubjectOfferedInSection({
        subject: sub,
        classId: sec.id,
        subjectInfoByKey: infoByKey,
        isCustomSubject: customSet.has(sub.trim().toLowerCase()),
      })
    );
    const sig = secSubs.map((s) => s.trim().toLowerCase()).join('|');
    const existing = groupMap.get(sig);
    if (existing) {
      existing.sections.push(sec);
    } else {
      groupMap.set(sig, { sections: [sec], subjects: secSubs });
    }
  }

  const out: MarksheetSubjectGroup[] = [];
  for (const [sig, entry] of groupMap.entries()) {
    const ids = new Set(entry.sections.map((s) => s.id));
    const secLabels = entry.sections.map((s) => getShortSectionLabel(s));
    const groupLabel =
      entry.sections.length === scope.sections.length
        ? scope.label
        : entry.sections.length === 1
        ? entry.sections[0].name
        : `${scope.gradeLevel} — Sec ${secLabels.join(', ')}`;
    out.push({
      key: sig || entry.sections.map((s) => s.id).join('-'),
      sections: entry.sections,
      sectionLabels: secLabels,
      label: groupLabel,
      subjects: entry.subjects,
      students: scope.students.filter((st) => ids.has(st.classId)),
    });
  }
  return out;
}

export function getSectionExtraBlankCount(params: {
  classId: string;
  defaultExtraBlankRows?: number;
  extraBlankRowsBySection?: Readonly<Record<string, number>>;
}): number {
  const { classId, defaultExtraBlankRows = 0, extraBlankRowsBySection } = params;
  const raw =
    extraBlankRowsBySection && Object.prototype.hasOwnProperty.call(extraBlankRowsBySection, classId)
      ? extraBlankRowsBySection[classId]
      : defaultExtraBlankRows;
  const num = Number(raw);
  if (!Number.isFinite(num)) return 0;
  return Math.max(0, Math.min(15, Math.round(num)));
}

export interface MarksheetBodyRowSlot {
  student: StudentRecord | null;
  classId: string;
  sectionLabel: string;
  isBlankExtra: boolean;
}

/**
 * Emits students grouped section-by-section, appending each section's configured
 * empty blank rows immediately after that section's own students.
 */
export function buildMarksheetGroupRowSlots(params: {
  sections: ReadonlyArray<ClassSection>;
  students: ReadonlyArray<StudentRecord>;
  defaultExtraBlankRows?: number;
  extraBlankRowsBySection?: Readonly<Record<string, number>>;
}): MarksheetBodyRowSlot[] {
  const {
    sections,
    students,
    defaultExtraBlankRows = 0,
    extraBlankRowsBySection,
  } = params;

  const slots: MarksheetBodyRowSlot[] = [];
  const handledStudentIds = new Set<string>();

  for (const sec of sections) {
    const secLabel = getShortSectionLabel(sec);
    const secStudents = students.filter((s) => s.classId === sec.id);
    for (const stu of secStudents) {
      handledStudentIds.add(stu.id);
      slots.push({
        student: stu,
        classId: sec.id,
        sectionLabel: secLabel,
        isBlankExtra: false,
      });
    }
    const extraCount = getSectionExtraBlankCount({
      classId: sec.id,
      defaultExtraBlankRows,
      extraBlankRowsBySection,
    });
    for (let i = 0; i < extraCount; i++) {
      slots.push({
        student: null,
        classId: sec.id,
        sectionLabel: secLabel,
        isBlankExtra: true,
      });
    }
  }

  for (const stu of students) {
    if (!handledStudentIds.has(stu.id)) {
      slots.push({
        student: stu,
        classId: stu.classId,
        sectionLabel: stu.section || '—',
        isBlankExtra: false,
      });
    }
  }

  return slots;
}

export function formatSubjectSectionBadge(
  info: Pick<MarksheetSubjectInfo, 'isSharedByAllSections' | 'sectionLabels'>,
  totalSections: number
): string {
  if (totalSections <= 1) return '';
  if (info.isSharedByAllSections) return 'All sections';
  return info.sectionLabels.length === 1
    ? `Sec ${info.sectionLabels[0]} only`
    : `Sec ${info.sectionLabels.join(', ')}`;
}

export function buildSectionBreakdownLines(
  breakdowns: ReadonlyArray<MarksheetSectionBreakdown>,
  selectedSubjects: ReadonlyArray<string>
): Array<{
  classId: string;
  sectionLabel: string;
  className: string;
  subjects: string[];
  studentCount: number;
}> {
  const selectedKeys = new Set(selectedSubjects.map((s) => s.trim().toLowerCase()));
  return breakdowns.map((b) => ({
    classId: b.classId,
    sectionLabel: b.sectionLabel,
    className: b.className,
    subjects: b.subjects.filter((s) => selectedKeys.has(s.trim().toLowerCase())),
    studentCount: b.studentCount,
  }));
}

export function isSubjectOfferedInSection(params: {
  subject: string;
  classId: string;
  subjectInfoByKey: ReadonlyMap<string, Pick<MarksheetSubjectInfo, 'sectionIds'>>;
  isCustomSubject?: boolean;
}): boolean {
  const { subject, classId, subjectInfoByKey, isCustomSubject } = params;
  if (isCustomSubject) return true;
  const info = subjectInfoByKey.get(subject.trim().toLowerCase());
  if (!info) return true;
  return info.sectionIds.includes(classId);
}

function normalizeTextToken(value: string | undefined | null): string {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function normalizeRollToken(value: string | undefined | null): string {
  const raw = String(value || '').trim().toLowerCase();
  if (!raw) return '';
  if (/^\d+$/.test(raw)) {
    return String(Number(raw));
  }
  return raw.replace(/\s+/g, '');
}

function matchStudentForAiRow(
  aiRow: DetectedMarkRow,
  students: ReadonlyArray<StudentRecord>,
  sectionLabelByClassId: ReadonlyMap<string, string>,
  alreadyMatchedIds: ReadonlySet<string>
): { student: StudentRecord | null; method: NormalizedDetectedStudentRow['matchMethod'] } {
  const candidates = students.filter((s) => !alreadyMatchedIds.has(s.id));
  if (candidates.length === 0) return { student: null, method: 'unmatched' };

  // 1. Exact studentId match
  if (aiRow.studentId) {
    const byId = candidates.find((s) => s.id === aiRow.studentId);
    if (byId) return { student: byId, method: 'id' };
  }

  const aiRoll = normalizeRollToken(aiRow.rollNo);
  const aiSec = normalizeTextToken(aiRow.section);
  const aiName = normalizeTextToken(aiRow.studentName);

  // 2. Roll + section match
  if (aiRoll && aiSec) {
    const byRollSec = candidates.find((s) => {
      const stuSec = normalizeTextToken(sectionLabelByClassId.get(s.classId) || s.section);
      return normalizeRollToken(s.rollNo) === aiRoll && stuSec === aiSec;
    });
    if (byRollSec) return { student: byRollSec, method: 'roll_section' };
  }

  // 3. Unique roll match (verify name doesn't wildly clash when multiple match)
  if (aiRoll) {
    const rollMatches = candidates.filter((s) => normalizeRollToken(s.rollNo) === aiRoll);
    if (rollMatches.length === 1) {
      return { student: rollMatches[0], method: 'roll' };
    }
    if (rollMatches.length > 1 && aiName) {
      const narrowed = rollMatches.find((s) => normalizeTextToken(s.fullName) === aiName);
      if (narrowed) return { student: narrowed, method: 'roll' };
    }
  }

  // 4. Normalized exact or substring name match
  if (aiName.length >= 3) {
    const exact = candidates.find((s) => normalizeTextToken(s.fullName) === aiName);
    if (exact) return { student: exact, method: 'name' };

    const aiTokens = aiName.split(' ').filter(Boolean);
    let best: { stu: StudentRecord; overlap: number } | null = null;
    for (const stu of candidates) {
      const stuTokens = new Set(normalizeTextToken(stu.fullName).split(' ').filter(Boolean));
      const overlap = aiTokens.filter((t) => stuTokens.has(t)).length;
      if (overlap >= Math.min(2, aiTokens.length) && (!best || overlap > best.overlap)) {
        best = { stu, overlap };
      }
    }
    if (best && best.overlap >= 1) {
      const threshold = Math.max(1, Math.ceil(aiTokens.length * 0.6));
      if (best.overlap >= threshold) {
        return { student: best.stu, method: 'name' };
      }
    }
  }

  return { student: null, method: 'unmatched' };
}

export function normalizeDetectedMarksheet(params: {
  payload: DetectedMarksheetPayload;
  students: ReadonlyArray<StudentRecord>;
  classes: ReadonlyArray<ClassSection>;
  subjects: ReadonlyArray<string>;
  currentMaxMarksBySubject: Readonly<Record<string, number>>;
  subjectSectionIdsByKey?: ReadonlyMap<string, Pick<MarksheetSubjectInfo, 'sectionIds'>>;
  preferDetectedMaxMarks?: boolean;
}): NormalizedDetectedSheet {
  const {
    payload,
    students,
    classes,
    subjects,
    currentMaxMarksBySubject,
    subjectSectionIdsByKey,
    preferDetectedMaxMarks = false,
  } = params;

  const sectionLabelByClassId = new Map(
    classes.map((c) => [c.id, getShortSectionLabel(c)])
  );

  // Merge max marks per subject
  const appliedMaxMarksBySubject: Record<string, number> = {};
  for (const sub of subjects) {
    const key = sub.trim().toLowerCase();
    const current = Number(currentMaxMarksBySubject[key]);
    const detectedEntry = Object.entries(payload.detectedMaxMarksBySubject || {}).find(
      ([k]) => k.trim().toLowerCase() === key
    );
    const detectedVal = detectedEntry ? Number(detectedEntry[1]) : NaN;
    if (preferDetectedMaxMarks && Number.isFinite(detectedVal) && detectedVal > 0) {
      appliedMaxMarksBySubject[key] = Math.round(detectedVal);
    } else if (Number.isFinite(current) && current > 0) {
      appliedMaxMarksBySubject[key] = Math.round(current);
    } else if (Number.isFinite(detectedVal) && detectedVal > 0) {
      appliedMaxMarksBySubject[key] = Math.round(detectedVal);
    } else {
      appliedMaxMarksBySubject[key] = 100;
    }
  }

  const matchedIds = new Set<string>();
  const matchedAiByStudentId = new Map<
    string,
    { row: DetectedMarkRow; method: NormalizedDetectedStudentRow['matchMethod'] }
  >();
  const unmatchedAiRows: DetectedMarkRow[] = [];

  for (const aiRow of payload.rows || []) {
    const { student, method } = matchStudentForAiRow(
      aiRow,
      students,
      sectionLabelByClassId,
      matchedIds
    );
    if (student) {
      matchedIds.add(student.id);
      matchedAiByStudentId.set(student.id, { row: aiRow, method });
    } else {
      const hasAnyValue = (aiRow.marks || []).some(
        (m) => m.status !== 'blank' || (m.rawText && m.rawText.trim() !== '')
      );
      if (hasAnyValue) {
        unmatchedAiRows.push(aiRow);
      }
    }
  }

  let reviewCount = 0;
  let detectedNumericCount = 0;
  let absentCount = 0;

  const rows: NormalizedDetectedStudentRow[] = students.map((stu) => {
    const match = matchedAiByStudentId.get(stu.id);
    const cells: Record<string, NormalizedDetectedCell> = {};

    for (const sub of subjects) {
      const key = sub.trim().toLowerCase();
      const offered = subjectSectionIdsByKey
        ? isSubjectOfferedInSection({
            subject: sub,
            classId: stu.classId,
            subjectInfoByKey: subjectSectionIdsByKey,
          })
        : true;

      if (!offered) {
        cells[key] = {
          subject: sub,
          rawText: '',
          scoreText: '',
          score: null,
          status: 'na',
          confidence: 'high',
          needsReview: false,
        };
        continue;
      }

      const maxScore = appliedMaxMarksBySubject[key] || 100;
      const aiMark = match?.row.marks.find(
        (m) => m.subject.trim().toLowerCase() === key
      );

      if (!aiMark || aiMark.status === 'blank') {
        cells[key] = {
          subject: sub,
          rawText: aiMark?.rawText || '',
          scoreText: '',
          score: null,
          status: 'blank',
          confidence: aiMark?.confidence || 'high',
          needsReview: false,
        };
        continue;
      }

      if (aiMark.status === 'absent') {
        absentCount += 1;
        cells[key] = {
          subject: sub,
          rawText: aiMark.rawText || 'A',
          scoreText: 'A',
          score: null,
          status: 'absent',
          confidence: aiMark.confidence,
          needsReview: aiMark.confidence === 'low',
          warning: aiMark.confidence === 'low' ? 'Verify absent mark' : undefined,
        };
        if (aiMark.confidence === 'low') reviewCount += 1;
        continue;
      }

      if (aiMark.status === 'unclear' || aiMark.score === null || !Number.isFinite(Number(aiMark.score))) {
        reviewCount += 1;
        const cleanRaw = (aiMark.rawText || '').trim();
        const shortInputVal = cleanRaw.length <= 6 && /^[\d./?a-zA-Z-]+$/.test(cleanRaw) ? cleanRaw : '';
        cells[key] = {
          subject: sub,
          rawText: cleanRaw,
          scoreText: shortInputVal,
          score: null,
          status: 'unclear',
          confidence: 'low',
          needsReview: true,
          warning: shortInputVal
            ? 'Handwriting unclear — enter score'
            : cleanRaw
            ? `Unclear (${cleanRaw.slice(0, 60)}${cleanRaw.length > 60 ? '…' : ''})`
            : 'Handwriting unclear — enter score',
        };
        continue;
      }

      const numericScore = Number(aiMark.score);
      let warning: string | undefined;
      let needsReview = aiMark.confidence === 'low';
      if (numericScore < 0) {
        warning = 'Negative score — verify';
        needsReview = true;
      } else if (numericScore > maxScore) {
        warning = `Exceeds max (${maxScore})`;
        needsReview = true;
      } else if (aiMark.confidence === 'low') {
        warning = 'Low confidence — verify';
      }

      if (needsReview) reviewCount += 1;
      detectedNumericCount += 1;

      const formattedScore = Number.isInteger(numericScore)
        ? String(numericScore)
        : String(Math.round(numericScore * 100) / 100);

      cells[key] = {
        subject: sub,
        rawText: aiMark.rawText || formattedScore,
        scoreText: formattedScore,
        score: numericScore,
        status: 'numeric',
        confidence: aiMark.confidence,
        needsReview,
        warning,
      };
    }

    return {
      student: stu,
      sectionLabel: sectionLabelByClassId.get(stu.classId) || stu.section || '',
      matchedFromAi: Boolean(match),
      matchMethod: match?.method || 'unmatched',
      cells,
    };
  });

  return {
    rows,
    unmatchedAiRows,
    appliedMaxMarksBySubject,
    reviewCount,
    detectedNumericCount,
    absentCount,
    matchedStudentsCount: matchedIds.size,
  };
}

export function buildBatchGradesFromDetectedReview(params: {
  rows: ReadonlyArray<NormalizedDetectedStudentRow>;
  subjects: ReadonlyArray<string>;
  maxMarksBySubject: Readonly<Record<string, number>>;
  existingGrades: ReadonlyArray<GradeRecord>;
  title: string;
  assessmentType: AssessmentType;
  term: string;
  testDate: string;
  passingScore?: number;
}): { entries: Array<Partial<GradeRecord>>; skippedInvalid: number } {
  const {
    rows,
    subjects,
    maxMarksBySubject,
    existingGrades,
    title,
    assessmentType,
    term,
    testDate,
    passingScore = 60,
  } = params;

  const trimmedTitle = title.trim();
  const titleKey = trimmedTitle.toLowerCase();
  const existingByKey = new Map<string, string>();
  for (const g of existingGrades) {
    if ((g.assessmentName || '').trim().toLowerCase() === titleKey) {
      existingByKey.set(`${g.studentId}::${g.subject.trim().toLowerCase()}`, g.id);
    }
  }

  const entries: Array<Partial<GradeRecord>> = [];
  let skippedInvalid = 0;

  for (const row of rows) {
    for (const sub of subjects) {
      const subKey = sub.trim().toLowerCase();
      const cell = row.cells[subKey];
      if (!cell || cell.status === 'na' || cell.status === 'blank' || cell.status === 'absent') {
        continue;
      }
      const raw = cell.scoreText.trim();
      if (!raw || /^(a|ab|abs|absent|-|—)$/i.test(raw)) continue;

      const parsed = Number(raw);
      const maxScore = Math.max(1, Number(maxMarksBySubject[subKey]) || 100);
      if (!Number.isFinite(parsed) || parsed < 0 || parsed > maxScore) {
        skippedInvalid += 1;
        continue;
      }

      const pct = Math.round((parsed / maxScore) * 1000) / 10;
      const { letterGrade, gpaPoints } = computeLetterAndGpa(pct, passingScore);
      const existingId = existingByKey.get(`${row.student.id}::${subKey}`);

      entries.push({
        ...(existingId ? { id: existingId } : {}),
        studentId: row.student.id,
        classId: row.student.classId,
        subject: sub,
        assessmentName: trimmedTitle,
        assessmentType,
        term,
        score: parsed,
        maxScore,
        percentage: pct,
        letterGrade,
        gpaPoints,
        remarks: '',
        gradedAt: testDate,
      });
    }
  }

  return { entries, skippedInvalid };
}

export interface EmptyMarksheetVisibilityOptions {
  includeLogo: boolean;
  includeAdmissionNo: boolean;
  includeTotalColumn: boolean;
  includeRemarksColumn: boolean;
  includeSubjectBreakdown: boolean;
  includeDate: boolean;
  includePageNumbers: boolean;
  includeSummaryCards: boolean;
  includeNote: boolean;
  includeInvigilatorSignature: boolean;
  includePrincipalSignature: boolean;
}

export const DEFAULT_MARKSHEET_VISIBILITY: EmptyMarksheetVisibilityOptions = {
  includeLogo: true,
  includeAdmissionNo: false,
  includeTotalColumn: true,
  includeRemarksColumn: true,
  includeSubjectBreakdown: true,
  includeDate: true,
  includePageNumbers: true,
  includeSummaryCards: true,
  includeNote: true,
  includeInvigilatorSignature: true,
  includePrincipalSignature: true,
};

export function buildMarksheetMetaLine(params: {
  subjectCount: number;
  studentCount: number;
  maxMarksMode: MarksheetMaxMarksMode;
  sumCustomMax?: number;
}): string {
  const { subjectCount, studentCount, maxMarksMode, sumCustomMax } = params;
  const maxLabel =
    maxMarksMode === 'blank'
      ? 'Full Marks: Write on upline'
      : Number.isFinite(sumCustomMax) && (sumCustomMax || 0) > 0
      ? `Full Marks: ${Math.round(sumCustomMax!)}`
      : 'Full Marks: Printed on upline';
  return `${subjectCount} Subject(s) · ${studentCount} Student(s) · ${maxLabel}`;
}

export function buildMarksheetSubtitle(params: {
  label: string;
  term?: string;
  assessmentType?: string;
  testDate?: string;
  includeDate: boolean;
}): string {
  const { label, term, assessmentType, testDate, includeDate } = params;
  const parts: string[] = [];
  if (label.trim()) parts.push(label.trim());
  if (term && term.trim()) parts.push(term.trim());
  if (assessmentType && assessmentType.trim()) parts.push(assessmentType.trim().toUpperCase());
  if (includeDate && testDate && testDate.trim()) parts.push(`Date: ${testDate.trim()}`);
  return parts.join('  ·  ');
}

export const MARKSHEET_FONT_SIZE_MIN = 6;
export const MARKSHEET_FONT_SIZE_MAX = 13;
export const MARKSHEET_FONT_SIZE_DEFAULT = 8.5;

export const MARKSHEET_FONT_SIZE_PRESETS: ReadonlyArray<{ label: string; size: number }> = [
  { label: 'Compact', size: 7 },
  { label: 'Normal', size: 8.5 },
  { label: 'Large', size: 10 },
  { label: 'XL', size: 11.5 },
];

export function clampMarksheetFontSize(value?: number | null): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return MARKSHEET_FONT_SIZE_DEFAULT;
  const clamped = Math.max(MARKSHEET_FONT_SIZE_MIN, Math.min(MARKSHEET_FONT_SIZE_MAX, num));
  return Math.round(clamped * 2) / 2;
}

export interface MarksheetFontScale {
  bodyFontSize: number;
  headFontSize: number;
  uplineFontSize: number;
  sectionTitleFontSize: number;
  breakdownFontSize: number;
  noteFontSize: number;
  scale: number;
}

export function computeMarksheetFontScale(fontSize?: number | null): MarksheetFontScale {
  const bodyFontSize = clampMarksheetFontSize(fontSize);
  const round1 = (v: number) => Math.round(v * 10) / 10;
  return {
    bodyFontSize,
    headFontSize: round1(Math.max(5.8, Math.min(12.5, bodyFontSize - 0.5))),
    uplineFontSize: round1(Math.max(5.8, Math.min(12.5, bodyFontSize - 0.5))),
    sectionTitleFontSize: round1(Math.max(6.8, Math.min(13.5, bodyFontSize + 0.5))),
    breakdownFontSize: round1(Math.max(6, Math.min(11.5, bodyFontSize - 0.6))),
    noteFontSize: round1(Math.max(6, Math.min(11.5, bodyFontSize - 0.7))),
    scale: round1(bodyFontSize / MARKSHEET_FONT_SIZE_DEFAULT),
  };
}

export interface MarksheetVerticalLayout {
  headRow1H: number;
  headRow2H: number;
  autoRowH: number;
  autoCellPadV: number;
  noteBlockH: number;
  sigBlockH: number;
  footerReserve: number;
  bottomReserve: number;
  estimatedGroupHeight: number;
  canFitOnSinglePage: boolean;
}

export function computeMarksheetVerticalLayout(params: {
  pageH: number;
  startY: number;
  rowCount: number;
  subjectCount: number;
  includeNote: boolean;
  includeInvigilatorSignature: boolean;
  includePrincipalSignature: boolean;
  hasFooter: boolean;
  sectionHeadingH?: number;
  fontSize?: number;
}): MarksheetVerticalLayout {
  const {
    pageH,
    startY,
    rowCount,
    subjectCount,
    includeNote,
    includeInvigilatorSignature,
    includePrincipalSignature,
    hasFooter,
    sectionHeadingH = 0,
    fontSize,
  } = params;

  const fonts = computeMarksheetFontScale(fontSize);
  const hasAnySig = includeInvigilatorSignature || includePrincipalSignature;
  const footerReserve = hasFooter ? 36 : 16;
  const sigBlockH = hasAnySig ? 42 : 0;
  const noteBlockH = includeNote ? Math.max(18, Math.ceil(fonts.noteFontSize * 2.2)) : 0;
  // Minimum 8pt clear safety buffer between table bottom and note/signatures/footer
  const bottomReserve = footerReserve + sigBlockH + noteBlockH + 8;

  const headRow1H = Math.max(
    subjectCount >= 8 ? 24 : 21,
    Math.ceil(fonts.headFontSize * 2.55)
  );
  const headRow2H = Math.max(18.5, Math.ceil(fonts.uplineFontSize * 2.25));
  const minRowH = Math.max(16, Math.round(fonts.bodyFontSize * 1.95 * 10) / 10);
  const maxRowH = Math.max(25, minRowH + 4);
  const safeRows = Math.max(1, rowCount);
  const availBodyH = Math.max(80, pageH - startY - sectionHeadingH - headRow1H - headRow2H - bottomReserve);
  const idealRowH = availBodyH / safeRows;
  // Scale row height gracefully to fit page size cleanly while never clipping the chosen font size
  const autoRowH = Math.max(minRowH, Math.min(maxRowH, idealRowH >= 23 && minRowH <= 23 ? 23 : idealRowH));
  const autoCellPadV = autoRowH <= 17.5 ? 2 : autoRowH <= 20 ? 3 : 4.4;
  const estimatedGroupHeight = sectionHeadingH + headRow1H + headRow2H + safeRows * autoRowH;
  const canFitOnSinglePage = startY + estimatedGroupHeight + bottomReserve <= pageH;

  return {
    headRow1H,
    headRow2H,
    autoRowH,
    autoCellPadV,
    noteBlockH,
    sigBlockH,
    footerReserve,
    bottomReserve,
    estimatedGroupHeight,
    canFitOnSinglePage,
  };
}

export interface MarksheetBottomPositions {
  needsNewPage: boolean;
  noteY: number | null;
  sigLineY: number | null;
  sigLabelY: number | null;
  footerLineY: number;
  footerTextY: number;
}

/**
 * Computes exact, strictly non-overlapping Y coordinates for note, signature lines/labels,
 * and footer below a rendered table. If available vertical space above the footer is
 * insufficient, `needsNewPage` is true so callers place the block cleanly on a new page.
 */
export function computeMarksheetBottomPositions(params: {
  pageH: number;
  lastTableFinalY: number;
  includeNote: boolean;
  includeInvigilatorSignature: boolean;
  includePrincipalSignature: boolean;
  hasFooter: boolean;
  noteFontSize?: number;
}): MarksheetBottomPositions {
  const {
    pageH,
    lastTableFinalY,
    includeNote,
    includeInvigilatorSignature,
    includePrincipalSignature,
    hasFooter,
    noteFontSize = 7.6,
  } = params;

  const hasAnySig = includeInvigilatorSignature || includePrincipalSignature;
  const footerLineY = pageH - 30;
  const footerTextY = pageH - 16;
  const bottomLimit = hasFooter ? footerLineY - 10 : pageH - 14;

  const noteGap = Math.max(13, Math.ceil(noteFontSize * 1.65));
  const noteHeight = includeNote ? noteGap + 6 : 0;
  const sigHeight = hasAnySig ? 40 : 0; // breathing space + line + label baseline
  const required = noteHeight + sigHeight;

  if (required === 0) {
    return {
      needsNewPage: false,
      noteY: null,
      sigLineY: null,
      sigLabelY: null,
      footerLineY,
      footerTextY,
    };
  }

  const needsNewPage = lastTableFinalY + required > bottomLimit;
  const anchorY = needsNewPage ? 44 : lastTableFinalY;

  let cursor = anchorY;
  let noteY: number | null = null;
  if (includeNote) {
    noteY = cursor + noteGap;
    cursor = noteY + 6;
  }

  let sigLineY: number | null = null;
  let sigLabelY: number | null = null;
  if (hasAnySig) {
    sigLineY = cursor + 24;
    sigLabelY = sigLineY + 12;
  }

  return {
    needsNewPage,
    noteY,
    sigLineY,
    sigLabelY,
    footerLineY,
    footerTextY,
  };
}

