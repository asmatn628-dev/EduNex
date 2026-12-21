import type { GuardianRelation, StudentRecord } from '../types/school.ts';
export type { GuardianRelation };

export function normalizeGuardianRelation(value?: unknown): GuardianRelation {
  const normalized = String(value ?? '').trim().toLowerCase();
  return normalized === 'guardian' ? 'guardian' : 'parent';
}

export function getGuardianRelationLabel(
  input?:
    | GuardianRelation
    | string
    | Pick<StudentRecord, 'guardianRelation'>
    | null
): 'Parent' | 'Guardian' {
  if (input && typeof input === 'object') {
    return normalizeGuardianRelation(input.guardianRelation) === 'guardian'
      ? 'Guardian'
      : 'Parent';
  }
  return normalizeGuardianRelation(input) === 'guardian' ? 'Guardian' : 'Parent';
}

export function formatGuardianWithName(
  student?: Pick<StudentRecord, 'guardianName' | 'guardianRelation'> | null
): string {
  const label = getGuardianRelationLabel(student);
  const name = (student?.guardianName || '').trim();
  return name ? `${label}: ${name}` : label;
}

export interface GenerateAdmissionNoParams {
  students: Array<Pick<StudentRecord, 'id' | 'admissionNo'>>;
  excludeStudentId?: string | null;
  year?: number;
  forceNew?: boolean;
}

export function normalizeAdmissionDigits(value?: unknown): string {
  return String(value ?? '').replace(/\D+/g, '');
}

export function generateNextAdmissionNo(params: GenerateAdmissionNoParams): string {
  const used = new Set<string>();
  const usedNumbers = new Set<number>();
  let maxSeq = 0;
  let totalCount = 0;

  for (const stu of params.students) {
    if (params.excludeStudentId && stu.id === params.excludeStudentId) continue;
    totalCount += 1;
    const raw = String(stu.admissionNo || '').trim();
    if (!raw) continue;
    if (/^\d+$/.test(raw)) {
      const seq = Number.parseInt(raw, 10);
      if (Number.isFinite(seq) && seq > 0) {
        used.add(raw);
        usedNumbers.add(seq);
        if (seq > maxSeq) {
          maxSeq = seq;
        }
      }
    }
  }

  let candidateSeq = Math.max(maxSeq, totalCount) + 1;
  while (usedNumbers.has(candidateSeq) || used.has(String(candidateSeq))) {
    candidateSeq += 1;
  }
  return String(candidateSeq);
}

export function resolveStudentAdmissionNo(params: {
  requestedAdmissionNo?: unknown;
  existingAdmissionNo?: unknown;
  students: Array<Pick<StudentRecord, 'id' | 'admissionNo'>>;
  excludeStudentId?: string | null;
  year?: number;
}): string {
  const requestedDigits = normalizeAdmissionDigits(params.requestedAdmissionNo);
  if (requestedDigits) return requestedDigits;

  const existing = String(params.existingAdmissionNo ?? '').trim();
  if (/^\d+$/.test(existing)) return existing;

  return generateNextAdmissionNo({
    students: params.students,
    excludeStudentId: params.excludeStudentId,
    year: params.year,
  });
}
