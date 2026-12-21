export interface StudentPosition {
  rank: number;
  ordinal: string;
  isTopThree: boolean;
}

/**
 * Formats a positive integer rank as an English ordinal string (1st, 2nd, 3rd, 4th, 11th, 21st, ...).
 */
export function formatOrdinal(rank: number): string {
  const n = Math.floor(Number(rank));
  if (!Number.isFinite(n) || n <= 0) return '—';
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  switch (n % 10) {
    case 1:
      return `${n}st`;
    case 2:
      return `${n}nd`;
    case 3:
      return `${n}rd`;
    default:
      return `${n}th`;
  }
}

/**
 * Computes competition rankings (1st, 2nd, 3rd, ...) ordered by descending percentage.
 * Ties receive the same rank (e.g. 95%, 95%, 90% -> 1st, 1st, 3rd).
 * Ineligible items (e.g. students with no graded assessments) map to null.
 */
export function computeStudentPositions<T>(
  items: ReadonlyArray<T>,
  getPercentage: (item: T) => number,
  isEligible: (item: T) => boolean = () => true
): Map<T, StudentPosition | null> {
  const result = new Map<T, StudentPosition | null>();
  const eligible: Array<{ item: T; pct: number }> = [];

  for (const item of items) {
    if (!isEligible(item)) {
      result.set(item, null);
      continue;
    }
    const raw = Number(getPercentage(item));
    if (!Number.isFinite(raw)) {
      result.set(item, null);
      continue;
    }
    eligible.push({ item, pct: Math.round(raw * 10) / 10 });
  }

  eligible.sort((a, b) => b.pct - a.pct);

  let currentRank = 0;
  let lastPct: number | null = null;
  eligible.forEach((entry, idx) => {
    if (lastPct === null || entry.pct !== lastPct) {
      currentRank = idx + 1;
      lastPct = entry.pct;
    }
    result.set(entry.item, {
      rank: currentRank,
      ordinal: formatOrdinal(currentRank),
      isTopThree: currentRank <= 3,
    });
  });

  return result;
}

/**
 * Determines whether a student or subject result should be treated as failing.
 */
export function isFailingResult(params: {
  percentage?: number | null;
  letterGrade?: string | null;
  passed?: boolean | null;
  passingScore?: number;
}): boolean {
  if (typeof params.passed === 'boolean') {
    return !params.passed;
  }
  const cleanGrade = String(params.letterGrade || '').trim().toUpperCase();
  if (cleanGrade === 'F' || cleanGrade === 'FAIL') {
    return true;
  }
  const threshold = Number.isFinite(params.passingScore) ? Number(params.passingScore) : 60;
  if (params.percentage !== null && params.percentage !== undefined) {
    const pct = Number(params.percentage);
    if (Number.isFinite(pct)) {
      return pct < threshold;
    }
  }
  return false;
}
