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

function extractAdmissionSequence(admissionNo: string, targetYear: number): number | null {
  const trimmed = admissionNo.trim();
  if (!trimmed) return null;

  // Match explicit ADM-YYYY-NNN first
  const yearScoped = trimmed.match(/^ADM[-/]?(\d{4})[-/](\d+)$/i);
  if (yearScoped) {
    const yr = Number(yearScoped[1]);
    const seq = Number(yearScoped[2]);
    if (yr === targetYear && Number.isFinite(seq) && seq > 0) {
      return seq;
    }
    return null;
  }

  // Match compact sequential forms like ADM-001 or ADM-12
  const simpleMatch = trimmed.match(/^ADM[-/](\d{1,5})$/i);
  if (simpleMatch) {
    const seq = Number(simpleMatch[1]);
    // Ignore 4-digit timestamp-derived legacy IDs >= 1000 when computing sequential counters
    if (Number.isFinite(seq) && seq > 0 && seq < 1000) {
      return seq;
    }
  }

  return null;
}

export function generateNextAdmissionNo(params: GenerateAdmissionNoParams): string {
  const year = params.year ?? new Date().getFullYear();
  const prefix = `ADM-${year}-`;
  const used = new Set<string>();
  let maxSeq = 0;

  for (const stu of params.students) {
    const adm = String(stu.admissionNo || '').trim();
    if (!adm) continue;
    used.add(adm.toUpperCase());
    const seq = extractAdmissionSequence(adm, year);
    if (seq !== null && seq > maxSeq) {
      maxSeq = seq;
    }
  }

  let candidateSeq = maxSeq + 1;
  while (true) {
    const candidate = `${prefix}${String(candidateSeq).padStart(3, '0')}`;
    if (!used.has(candidate.toUpperCase())) {
      return candidate;
    }
    candidateSeq += 1;
  }
}

export function resolveStudentAdmissionNo(params: {
  requestedAdmissionNo?: unknown;
  existingAdmissionNo?: unknown;
  students: Array<Pick<StudentRecord, 'id' | 'admissionNo'>>;
  excludeStudentId?: string | null;
  year?: number;
}): string {
  const requested = String(params.requestedAdmissionNo ?? '').trim();
  if (requested) return requested;

  const existing = String(params.existingAdmissionNo ?? '').trim();
  if (existing) return existing;

  return generateNextAdmissionNo({
    students: params.students,
    excludeStudentId: params.excludeStudentId,
    year: params.year,
  });
}
