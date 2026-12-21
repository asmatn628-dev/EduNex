import type { GradeRecord } from '../types/school';
import { normalizeSubjectList } from './sectionSubjects.ts';

export interface TestSubjectConfig {
  subject: string;
  maxScore: number;
}

export interface TestTemplateMatch {
  sourceAssessmentName?: string;
  sourceDate?: string;
  subjects: TestSubjectConfig[];
  fromPreviousTest: boolean;
}

const STORAGE_PREFIX = 'edunex_last_test_tpl:';

/**
 * Extracts the latest test's subject list and per-subject total marks for a given classId.
 * Falls back to the most recent test across the institute if the section has none yet,
 * and finally falls back to the section's configured subjects with defaultMaxScore.
 */
export function getLatestTestTemplate(params: {
  grades: ReadonlyArray<GradeRecord>;
  classId: string;
  sectionSubjects: ReadonlyArray<string>;
  defaultMaxScore?: number;
  savedTemplate?: ReadonlyArray<TestSubjectConfig> | null;
}): TestTemplateMatch {
  const { grades, classId, sectionSubjects, defaultMaxScore = 100, savedTemplate } = params;

  const pickLatestFromPool = (pool: ReadonlyArray<GradeRecord>): TestTemplateMatch | null => {
    if (pool.length === 0) return null;

    // Group by (gradedAt + assessmentName) so a multi-subject test stays grouped together
    const grouped = new Map<
      string,
      { assessmentName: string; date: string; orderIdx: number; subjectMax: Map<string, { subject: string; maxScore: number }> }
    >();

    pool.forEach((g, idx) => {
      const name = (g.assessmentName || '').trim();
      const date = (g.gradedAt || '').trim();
      if (!name) return;
      const key = `${date}::${name.toLowerCase()}`;
      let entry = grouped.get(key);
      if (!entry) {
        entry = {
          assessmentName: name,
          date,
          orderIdx: idx,
          subjectMax: new Map(),
        };
        grouped.set(key, entry);
      } else if (idx > entry.orderIdx) {
        entry.orderIdx = idx;
      }
      const subName = (g.subject || '').trim();
      if (subName) {
        const subKey = subName.toLowerCase();
        const maxVal = Number(g.maxScore);
        entry.subjectMax.set(subKey, {
          subject: subName,
          maxScore: Number.isFinite(maxVal) && maxVal > 0 ? maxVal : defaultMaxScore,
        });
      }
    });

    const sorted = Array.from(grouped.values()).sort((a, b) => {
      const dateCmp = b.date.localeCompare(a.date);
      if (dateCmp !== 0) return dateCmp;
      return b.orderIdx - a.orderIdx;
    });

    const latest = sorted[0];
    if (!latest || latest.subjectMax.size === 0) return null;

    return {
      sourceAssessmentName: latest.assessmentName,
      sourceDate: latest.date || undefined,
      subjects: Array.from(latest.subjectMax.values()),
      fromPreviousTest: true,
    };
  };

  // 1. Prefer the latest test recorded in this exact section
  if (classId) {
    const sectionGrades = grades.filter(
      (g) => g.classId === classId && g.assessmentType !== 'homework'
    );
    const sectionMatch = pickLatestFromPool(sectionGrades);
    if (sectionMatch) return sectionMatch;
  }

  // 2. Check locally saved template for this section (e.g., created right before reload)
  if (Array.isArray(savedTemplate) && savedTemplate.length > 0) {
    const cleaned = savedTemplate
      .map((item) => ({
        subject: String(item.subject || '').trim(),
        maxScore:
          Number.isFinite(Number(item.maxScore)) && Number(item.maxScore) > 0
            ? Number(item.maxScore)
            : defaultMaxScore,
      }))
      .filter((item) => Boolean(item.subject));
    if (cleaned.length > 0) {
      return {
        subjects: cleaned,
        fromPreviousTest: true,
      };
    }
  }

  // 3. Fallback to the latest test across the whole institute
  const anyMatch = pickLatestFromPool(grades.filter((g) => g.assessmentType !== 'homework'));
  if (anyMatch) return anyMatch;

  // 4. Default to the section's configured subjects
  const normalized = normalizeSubjectList(sectionSubjects);
  return {
    subjects: normalized.map((subject) => ({ subject, maxScore: defaultMaxScore })),
    fromPreviousTest: false,
  };
}

export function saveLatestTestTemplate(
  classId: string,
  subjects: ReadonlyArray<TestSubjectConfig>,
  assessmentName?: string
): void {
  if (typeof window === 'undefined' || !classId || subjects.length === 0) return;
  try {
    const cleaned = subjects
      .map((s) => ({
        subject: s.subject.trim(),
        maxScore: Math.max(1, Number(s.maxScore) || 100),
      }))
      .filter((s) => Boolean(s.subject));
    if (cleaned.length === 0) return;
    window.localStorage.setItem(
      `${STORAGE_PREFIX}${classId}`,
      JSON.stringify({
        assessmentName: assessmentName || '',
        subjects: cleaned,
        savedAt: new Date().toISOString(),
      })
    );
  } catch {
    // Ignore storage quota / private mode errors
  }
}

export function loadLatestTestTemplate(classId: string): TestSubjectConfig[] | null {
  if (typeof window === 'undefined' || !classId) return null;
  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${classId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { subjects?: TestSubjectConfig[] };
    if (!Array.isArray(parsed?.subjects)) return null;
    return parsed.subjects.filter(
      (s) => s && typeof s.subject === 'string' && Number(s.maxScore) > 0
    );
  } catch {
    return null;
  }
}
