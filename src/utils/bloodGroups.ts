export const DEFAULT_BLOOD_GROUP = 'Not Set';

export const BLOOD_GROUP_OPTIONS = [
  'Not Set',
  'A+',
  'A-',
  'B+',
  'B-',
  'AB+',
  'AB-',
  'O+',
  'O-',
] as const;

export function getBloodGroupOptions(currentValue?: string): string[] {
  const clean = (currentValue || '').trim();
  if (!clean || BLOOD_GROUP_OPTIONS.includes(clean as (typeof BLOOD_GROUP_OPTIONS)[number])) {
    return [...BLOOD_GROUP_OPTIONS];
  }
  return [...BLOOD_GROUP_OPTIONS, clean];
}

export function normalizeBloodGroup(value?: string | null): string {
  const clean = (value || '').trim();
  return clean || DEFAULT_BLOOD_GROUP;
}
