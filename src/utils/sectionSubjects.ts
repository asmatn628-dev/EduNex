import type { ClassSection } from '../types/school';

export const DEFAULT_SECTION_SUBJECTS = ['Urdu', 'English'] as const;

export const COMMON_SUBJECT_SUGGESTIONS = [
  'Urdu',
  'English',
  'Mathematics',
  'Science',
  'Islamiat',
  'Social Studies',
  'Computer Science',
  'Physics',
  'Chemistry',
  'Biology',
] as const;

export function normalizeSubjectList(raw: ReadonlyArray<string> | undefined | null): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const trimmed = String(item || '').trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

export function getEffectiveSectionSubjects(
  cls?: Pick<ClassSection, 'subjects'> | null
): string[] {
  const normalized = normalizeSubjectList(cls?.subjects);
  return normalized.length > 0 ? normalized : [...DEFAULT_SECTION_SUBJECTS];
}

export function getAllSectionSubjects(
  classes: ReadonlyArray<Pick<ClassSection, 'subjects'>>,
  extraNames: ReadonlyArray<string> = []
): string[] {
  const collected: string[] = [];
  for (const cls of classes) {
    for (const sub of getEffectiveSectionSubjects(cls)) {
      collected.push(sub);
    }
  }
  for (const extra of extraNames) {
    collected.push(extra);
  }
  const normalized = normalizeSubjectList(collected);
  return normalized.length > 0 ? normalized : [...DEFAULT_SECTION_SUBJECTS];
}
