export function normalizePhone(phone: string): string {
  return String(phone || '').replace(/\D/g, '');
}

export function getCanonicalPhoneKey(phone?: string): string {
  const digits = normalizePhone(phone || '');
  if (!digits) return '';
  if (digits.length >= 10) return digits.slice(-10);
  if (digits.length >= 7) return digits;
  return '';
}

export function phonesMatch(a?: string, b?: string): boolean {
  const da = normalizePhone(a || '');
  const db = normalizePhone(b || '');
  if (!da || !db) return false;
  if (da === db) return true;
  // Normalize local leading-0 numbers (e.g. 03001234567) against international format (+923001234567)
  const na = da.length === 11 && da.startsWith('0') ? da.slice(1) : da;
  const nb = db.length === 11 && db.startsWith('0') ? db.slice(1) : db;
  if (na === nb) return true;
  if (na.length >= 10 && nb.length >= 10) {
    return na.slice(-10) === nb.slice(-10);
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
