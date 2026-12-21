import type { ClassSection } from '../types/school';

export const EARLY_YEARS_CLASS_OPTIONS = ['PG', 'Nursery', 'Prep'] as const;
export const NUMBERED_CLASS_OPTIONS = Array.from({ length: 12 }, (_, idx) => `Class ${idx + 1}`);

export function getClassSortRank(label: string): [number, number, string] {
  const norm = label.trim().toLowerCase();
  if (norm === 'pg' || norm === 'playgroup' || norm === 'play group') return [0, 0, norm];
  if (norm === 'nursery') return [0, 1, norm];
  if (norm === 'prep' || norm === 'kg' || norm === 'kindergarten') return [0, 2, norm];
  const numMatch = norm.match(/^(?:class|grade|std)?\s*(\d+)$/);
  if (numMatch) return [1, Number(numMatch[1]), norm];
  return [2, 0, norm];
}

export function sortClassLabels(a: string, b: string): number {
  const [ga, na, sa] = getClassSortRank(a);
  const [gb, nb, sb] = getClassSortRank(b);
  if (ga !== gb) return ga - gb;
  if (na !== nb) return na - nb;
  return sa.localeCompare(sb);
}

export function mergeClassLabels(labels: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of labels) {
    const clean = raw.trim().slice(0, 40);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

export function getOrderedClassLabels(
  classCatalog: ReadonlyArray<string> | undefined,
  classes: ReadonlyArray<Pick<ClassSection, 'gradeLevel' | 'name'>>
): string[] {
  const combined = [
    ...(classCatalog || []),
    ...classes.map((c) => c.gradeLevel || c.name || ''),
  ];
  return mergeClassLabels(combined).sort(sortClassLabels);
}
