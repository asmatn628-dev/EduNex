export function normalizePhone(phone: string): string {
  return String(phone || '').replace(/\D/g, '');
}

export function phonesMatch(a?: string, b?: string): boolean {
  const da = normalizePhone(a || '');
  const db = normalizePhone(b || '');
  if (!da || !db) return false;
  if (da === db) return true;
  // Allow matching when one number omits the country code (e.g. 10-digit local vs +1 + 10-digit)
  if (da.length >= 10 && db.length >= 10) {
    return da.endsWith(db) || db.endsWith(da);
  }
  return false;
}

const HONORIFIC_PREFIXES = new Set([
  'dr',
  'mr',
  'mrs',
  'ms',
  'miss',
  'prof',
  'sir',
  'madam',
  'principal',
]);

export function extractFirstName(fullName: string): string {
  const parts = String(fullName || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  for (const part of parts) {
    const clean = part.replace(/[^a-zA-Z0-9]/g, '');
    if (!clean) continue;
    if (HONORIFIC_PREFIXES.has(clean.toLowerCase()) && parts.length > 1) {
      continue;
    }
    return clean;
  }
  return 'User';
}

export function extractClassToken(gradeLevelOrName: string): string {
  const trimmed = String(gradeLevelOrName || '').trim();
  const strippedPrefix = trimmed.replace(/^(grade|class|std|standard)\s+/i, '');
  const clean = strippedPrefix.replace(/[^a-zA-Z0-9]/g, '');
  return clean || 'Class';
}

/**
 * Student temporary password format: ClassRollNoFirstName
 * Example: Grade 10, Roll 01, Maya Lin -> 1001Maya
 */
export function buildStudentTempPassword(
  gradeLevelOrClassName: string,
  rollNo: string,
  studentFullName: string
): string {
  const classToken = extractClassToken(gradeLevelOrClassName);
  const rollToken = String(rollNo || '').trim().replace(/\s+/g, '') || '01';
  const firstName = extractFirstName(studentFullName);
  return `${classToken}${rollToken}${firstName}`;
}

/**
 * Parent temporary password format: ClassRollNoParentFirstName
 * Example: Grade 10, Roll 01, Grace Lin -> 1001Grace
 */
export function buildParentTempPassword(
  gradeLevelOrClassName: string,
  rollNo: string,
  parentFullName: string
): string {
  const classToken = extractClassToken(gradeLevelOrClassName);
  const rollToken = String(rollNo || '').trim().replace(/\s+/g, '') || '01';
  const parentFirst = extractFirstName(parentFullName);
  return `${classToken}${rollToken}${parentFirst}`;
}

/**
 * Teacher temporary password format: AmountofpayrollFirstname
 * Example: Net payroll 5630, Dr. Elena Vance -> 5630Elena
 */
export function buildTeacherTempPassword(
  payrollAmount: number,
  teacherFullName: string
): string {
  const amountToken = String(Math.round(Math.max(0, Number(payrollAmount) || 0)));
  const firstName = extractFirstName(teacherFullName);
  return `${amountToken}${firstName}`;
}
