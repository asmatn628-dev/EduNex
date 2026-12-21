export interface MarksCellCoords {
  studentIndex: number;
  subjectIndex: number;
}

/**
 * Computes the next marks input cell in column-major order:
 * down the same subject column (next student), then top of the next subject column.
 */
export function getNextMarksCell(params: {
  studentIndex: number;
  subjectIndex: number;
  studentCount: number;
  subjectCount: number;
  wrap?: boolean;
}): MarksCellCoords | null {
  const { studentIndex, subjectIndex, studentCount, subjectCount, wrap = true } = params;
  if (studentCount <= 0 || subjectCount <= 0) {
    return null;
  }

  const safeStudent = Math.max(0, Math.min(studentCount - 1, Math.trunc(studentIndex)));
  const safeSubject = Math.max(0, Math.min(subjectCount - 1, Math.trunc(subjectIndex)));

  if (safeStudent + 1 < studentCount) {
    return { studentIndex: safeStudent + 1, subjectIndex: safeSubject };
  }
  if (safeSubject + 1 < subjectCount) {
    return { studentIndex: 0, subjectIndex: safeSubject + 1 };
  }
  if (wrap) {
    return { studentIndex: 0, subjectIndex: 0 };
  }
  return null;
}

export function getMarksInputDataKey(studentId: string, subject: string): string {
  return `${studentId}::${subject.trim().toLowerCase()}`;
}

export function isShiftKeyEvent(key?: string, code?: string): boolean {
  return key === 'Shift' || code === 'ShiftLeft' || code === 'ShiftRight';
}

export function isAdvanceMarksKey(key?: string, code?: string, keyCode?: number): boolean {
  if (keyCode === 13) return true;
  if (code === 'Enter' || code === 'NumpadEnter') return true;
  return key === 'Enter' || key === 'Next' || key === 'Go' || key === 'Done';
}

export function sanitizeMarksInputValue(raw: string): string {
  const cleaned = String(raw ?? '').replace(/[^0-9.]/g, '');
  const dotIdx = cleaned.indexOf('.');
  if (dotIdx === -1) return cleaned;
  return cleaned.slice(0, dotIdx + 1) + cleaned.slice(dotIdx + 1).replace(/\./g, '');
}
