import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Loader2, Sparkles } from 'lucide-react';
import type { GuardianRelation, StudentRecord } from '../types/school';
import { findMatchingParentInStudents, type ParentLookupMatch } from '../utils/familyFees';
import { getGuardianRelationLabel } from '../utils/studentIdentity';

export interface OptionalStudentProfileFields {
  dob: string;
  address: string;
  cnic: string;
  caste: string;
  motherTongue: string;
  religion: string;
  gender: '' | 'male' | 'female' | 'other';
  nationality: string;
  birthPlace: string;
  guardianCnic: string;
  guardianOccupation: string;
  guardianEducation: string;
  guardianCaste: string;
  guardianMotherTongue: string;
  guardianAddress: string;
}

export const EMPTY_OPTIONAL_STUDENT_FIELDS: OptionalStudentProfileFields = {
  dob: '',
  address: '',
  cnic: '',
  caste: '',
  motherTongue: '',
  religion: '',
  gender: '',
  nationality: '',
  birthPlace: '',
  guardianCnic: '',
  guardianOccupation: '',
  guardianEducation: '',
  guardianCaste: '',
  guardianMotherTongue: '',
  guardianAddress: '',
};

export function extractOptionalStudentFields(
  stu?: Partial<StudentRecord> | null
): OptionalStudentProfileFields {
  return {
    dob: stu?.dob && stu.dob !== '2010-01-01' ? stu.dob : '',
    address: stu?.address || '',
    cnic: stu?.cnic || '',
    caste: stu?.caste || '',
    motherTongue: stu?.motherTongue || '',
    religion: stu?.religion || '',
    gender:
      stu?.gender === 'male' || stu?.gender === 'female' || stu?.gender === 'other'
        ? stu.gender
        : '',
    nationality: stu?.nationality || '',
    birthPlace: stu?.birthPlace || '',
    guardianCnic: stu?.guardianCnic || '',
    guardianOccupation: stu?.guardianOccupation || '',
    guardianEducation: stu?.guardianEducation || '',
    guardianCaste: stu?.guardianCaste || '',
    guardianMotherTongue: stu?.guardianMotherTongue || '',
    guardianAddress: stu?.guardianAddress || '',
  };
}

interface ParentPhoneFirstFieldsProps {
  students: StudentRecord[];
  excludeStudentId?: string | null;
  token?: string | null;
  guardianRelation: GuardianRelation;
  onRelationChange: (rel: GuardianRelation) => void;
  guardianPhone: string;
  onPhoneChange: (phone: string) => void;
  guardianName: string;
  onNameChange: (name: string) => void;
  guardianEmail?: string;
  onEmailChange?: (email: string) => void;
  showEmail?: boolean;
  optionalFields: OptionalStudentProfileFields;
  onOptionalFieldsChange: (next: OptionalStudentProfileFields) => void;
  onParentMatchChange?: (match: ParentLookupMatch | null) => void;
  compact?: boolean;
}

export const ParentPhoneFirstFields: React.FC<ParentPhoneFirstFieldsProps> = ({
  students,
  excludeStudentId,
  token,
  guardianRelation,
  onRelationChange,
  guardianPhone,
  onPhoneChange,
  guardianName,
  onNameChange,
  guardianEmail = '',
  onEmailChange,
  showEmail = true,
  optionalFields,
  onOptionalFieldsChange,
  onParentMatchChange,
  compact = false,
}) => {
  const [lookingUp, setLookingUp] = useState(false);
  const [matchedParent, setMatchedParent] = useState<ParentLookupMatch | null>(null);
  const lastLookupDigitsRef = useRef<string>('');
  const nameAutoFilledRef = useRef(false);

  const applyMatch = (match: ParentLookupMatch) => {
    setMatchedParent(match);
    onParentMatchChange?.(match);
    if (match.guardianName && (!guardianName.trim() || nameAutoFilledRef.current)) {
      onNameChange(match.guardianName);
      nameAutoFilledRef.current = true;
    }
    if (match.guardianRelation && !guardianName.trim()) {
      onRelationChange(match.guardianRelation);
    }
    if (showEmail && onEmailChange && match.guardianEmail && !guardianEmail.trim()) {
      onEmailChange(match.guardianEmail);
    }
    const nextOpt: OptionalStudentProfileFields = { ...optionalFields };
    let changed = false;
    const fill = (key: keyof OptionalStudentProfileFields, val?: string) => {
      if (val && val.trim() && !nextOpt[key]) {
        (nextOpt as unknown as Record<string, string>)[key] = val.trim();
        changed = true;
      }
    };
    fill('guardianCnic', match.guardianCnic);
    fill('guardianOccupation', match.guardianOccupation);
    fill('guardianEducation', match.guardianEducation);
    fill('guardianCaste', match.guardianCaste);
    fill('guardianMotherTongue', match.guardianMotherTongue);
    fill('guardianAddress', match.guardianAddress);
    fill('address', match.address);
    if (changed) onOptionalFieldsChange(nextOpt);
  };

  useEffect(() => {
    const digits = guardianPhone.replace(/\D/g, '');
    if (digits.length < 7) {
      setMatchedParent(null);
      onParentMatchChange?.(null);
      lastLookupDigitsRef.current = '';
      return;
    }

    // Immediate local match inside current institute
    const localMatch = findMatchingParentInStudents(
      students,
      guardianPhone,
      excludeStudentId || undefined
    );
    if (localMatch && lastLookupDigitsRef.current !== digits) {
      lastLookupDigitsRef.current = digits;
      applyMatch(localMatch);
    }

    if (!token || digits.length < 10) return;

    const timer = window.setTimeout(async () => {
      setLookingUp(true);
      try {
        const res = await fetch(
          `/api/parents/lookup?phone=${encodeURIComponent(guardianPhone.trim())}`,
          {
            headers: { Authorization: `Bearer ${token}` },
          }
        );
        if (!res.ok) return;
        const data = (await res.json()) as { found?: boolean } & Partial<ParentLookupMatch>;
        if (data?.found && (data.guardianName || data.matchedStudentCount || data.otherInstituteCount)) {
          lastLookupDigitsRef.current = digits;
          applyMatch({
            guardianRelation: data.guardianRelation,
            guardianName: data.guardianName || '',
            guardianPhone: data.guardianPhone || guardianPhone,
            guardianEmail: data.guardianEmail || '',
            guardianCnic: data.guardianCnic,
            guardianOccupation: data.guardianOccupation,
            guardianEducation: data.guardianEducation,
            guardianCaste: data.guardianCaste,
            guardianMotherTongue: data.guardianMotherTongue,
            guardianAddress: data.guardianAddress,
            address: data.address,
            siblingNames: data.siblingNames || [],
            matchedStudentCount: data.matchedStudentCount || 0,
            otherInstituteCount: data.otherInstituteCount || 0,
            passwordAlreadySet: Boolean(data.passwordAlreadySet),
          });
        } else if (!localMatch) {
          setMatchedParent(null);
          onParentMatchChange?.(null);
        }
      } catch {
        // Offline or network lookup failure is non-fatal
      } finally {
        setLookingUp(false);
      }
    }, 350);

    return () => window.clearTimeout(timer);
    // Intentionally keyed on phone + student list + token
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guardianPhone, students, excludeStudentId, token]);

  const relLabel = getGuardianRelationLabel(guardianRelation);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold text-[#1E293B]">
          Family Contact (Enter Phone First to Auto-Fill)
        </span>
        <div
          role="group"
          aria-label="Select Parent or Guardian"
          className="inline-flex items-center gap-1 rounded-lg border border-[#E5DFD3] bg-[#FAF8F4] p-0.5"
        >
          {(['parent', 'guardian'] as const).map((rel) => {
            const active = guardianRelation === rel;
            return (
              <button
                key={rel}
                type="button"
                onClick={() => onRelationChange(rel)}
                aria-pressed={active}
                className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors ${
                  active
                    ? 'bg-[#1B4332] text-[#FAF8F4] shadow-sm'
                    : 'text-[#526071] hover:text-[#1E293B]'
                }`}
              >
                {rel === 'parent' ? 'Parent' : 'Guardian'}
              </button>
            );
          })}
        </div>
      </div>

      <div
        className={`grid grid-cols-1 ${
          compact ? 'sm:grid-cols-2' : showEmail ? 'sm:grid-cols-2 lg:grid-cols-3' : 'sm:grid-cols-2'
        } gap-3`}
      >
        {/* Phone Number FIRST */}
        <div>
          <label className="block text-xs font-semibold text-[#526071] mb-1">
            {relLabel} Phone Number (Login & Lookup)
          </label>
          <div className="relative">
            <input
              type="text"
              required
              value={guardianPhone}
              onChange={(e) => {
                onPhoneChange(e.target.value);
                if (!e.target.value.trim()) {
                  setMatchedParent(null);
                  onParentMatchChange?.(null);
                  lastLookupDigitsRef.current = '';
                }
              }}
              placeholder="03001234567"
              className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm font-mono pr-8"
            />
            {lookingUp && (
              <Loader2 className="w-3.5 h-3.5 text-[#1B4332] animate-spin absolute right-2.5 top-1/2 -translate-y-1/2" />
            )}
          </div>
        </div>

        {/* Name auto-filled if phone already exists */}
        <div>
          <label className="block text-xs font-semibold text-[#526071] mb-1">
            {relLabel} Name
          </label>
          <input
            type="text"
            required
            value={guardianName}
            onChange={(e) => {
              nameAutoFilledRef.current = false;
              onNameChange(e.target.value);
            }}
            placeholder={guardianRelation === 'guardian' ? 'Guardian Name' : 'Parent Name'}
            className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
          />
        </div>

        {showEmail && onEmailChange && (
          <div>
            <label className="block text-xs font-semibold text-[#526071] mb-1">
              {relLabel} Email (Optional)
            </label>
            <input
              type="email"
              value={guardianEmail}
              onChange={(e) => onEmailChange(e.target.value)}
              placeholder="contact@example.com"
              className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
            />
          </div>
        )}
      </div>

      {matchedParent && (
        <div className="rounded-xl border border-[#1B4332]/25 bg-[#1B4332]/[0.06] px-3 py-2 text-[11px] text-[#1B4332] flex items-start gap-2">
          <Sparkles className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <div className="font-semibold">
              Existing parent matched &amp; auto-filled: {matchedParent.guardianName || relLabel}
            </div>
            <div className="text-[#1E293B]/80">
              {matchedParent.matchedStudentCount > 0 && (
                <span>
                  {matchedParent.matchedStudentCount}{' '}
                  {matchedParent.matchedStudentCount === 1 ? 'child' : 'children'} here
                  {matchedParent.siblingNames.length > 0
                    ? ` (${matchedParent.siblingNames.slice(0, 3).join(', ')})`
                    : ''}
                </span>
              )}
              {matchedParent.matchedStudentCount > 0 && (matchedParent.otherInstituteCount || 0) > 0 && ' · '}
              {(matchedParent.otherInstituteCount || 0) > 0 && (
                <span>Also linked in other institute/s</span>
              )}
              {matchedParent.passwordAlreadySet && (
                <>
                  {(matchedParent.matchedStudentCount > 0 || (matchedParent.otherInstituteCount || 0) > 0) && ' · '}
                  <span className="font-semibold text-emerald-700">
                    Password already set
                  </span>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

interface OptionalStudentFieldsSectionProps {
  values: OptionalStudentProfileFields;
  onChange: (next: OptionalStudentProfileFields) => void;
  guardianRelation: GuardianRelation;
  defaultOpen?: boolean;
}

export const OptionalStudentFieldsSection: React.FC<OptionalStudentFieldsSectionProps> = ({
  values,
  onChange,
  guardianRelation,
  defaultOpen = false,
}) => {
  const [open, setOpen] = useState(defaultOpen);
  const relLabel = getGuardianRelationLabel(guardianRelation);

  const filledCount = Object.values(values).filter((v) => String(v || '').trim().length > 0).length;

  const set = <K extends keyof OptionalStudentProfileFields>(
    key: K,
    value: OptionalStudentProfileFields[K]
  ) => {
    onChange({ ...values, [key]: value });
  };

  return (
    <div className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4]/70 overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left text-xs font-semibold text-[#1E293B] hover:bg-[#F3EFE6]/70 transition-colors"
      >
        <span>
          Optional Student &amp; {relLabel} Details (CNIC, DOB, Caste, Language...)
          {filledCount > 0 && (
            <span className="ml-2 font-mono text-[11px] font-medium text-[#1B4332]">
              {filledCount} filled
            </span>
          )}
        </span>
        {open ? (
          <ChevronUp className="w-4 h-4 text-[#526071] shrink-0" />
        ) : (
          <ChevronDown className="w-4 h-4 text-[#526071] shrink-0" />
        )}
      </button>

      {open && (
        <div className="px-3.5 pb-4 pt-2 border-t border-[#E5DFD3] space-y-4">
          <div className="space-y-2">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-[#526071]">
              Student Optional Details
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#526071] mb-1">
                  Date of Birth
                </label>
                <input
                  type="date"
                  value={values.dob}
                  onChange={(e) => set('dob', e.target.value)}
                  className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#526071] mb-1">
                  CNIC / B-Form
                </label>
                <input
                  type="text"
                  value={values.cnic}
                  onChange={(e) => set('cnic', e.target.value)}
                  placeholder="35202-1234567-1"
                  className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#526071] mb-1">Gender</label>
                <select
                  value={values.gender}
                  onChange={(e) =>
                    set('gender', e.target.value as OptionalStudentProfileFields['gender'])
                  }
                  className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
                >
                  <option value="">Not specified</option>
                  <option value="male">Male</option>
                  <option value="female">Female</option>
                  <option value="other">Other</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#526071] mb-1">Caste</label>
                <input
                  type="text"
                  value={values.caste}
                  onChange={(e) => set('caste', e.target.value)}
                  placeholder="Optional"
                  className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#526071] mb-1">
                  Mother Tongue
                </label>
                <input
                  type="text"
                  value={values.motherTongue}
                  onChange={(e) => set('motherTongue', e.target.value)}
                  placeholder="e.g. Urdu, Punjabi, Sindhi"
                  className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#526071] mb-1">Religion</label>
                <input
                  type="text"
                  value={values.religion}
                  onChange={(e) => set('religion', e.target.value)}
                  placeholder="Optional"
                  className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#526071] mb-1">
                  Nationality
                </label>
                <input
                  type="text"
                  value={values.nationality}
                  onChange={(e) => set('nationality', e.target.value)}
                  placeholder="e.g. Pakistani"
                  className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#526071] mb-1">
                  Place of Birth
                </label>
                <input
                  type="text"
                  value={values.birthPlace}
                  onChange={(e) => set('birthPlace', e.target.value)}
                  placeholder="City / town"
                  className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#526071] mb-1">
                  Home Address
                </label>
                <input
                  type="text"
                  value={values.address}
                  onChange={(e) => set('address', e.target.value)}
                  placeholder="Street, area, city"
                  className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
                />
              </div>
            </div>
          </div>

          <div className="space-y-2 pt-3 border-t border-[#E5DFD3]">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-[#526071]">
              {relLabel} Optional Details
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#526071] mb-1">
                  {relLabel} CNIC
                </label>
                <input
                  type="text"
                  value={values.guardianCnic}
                  onChange={(e) => set('guardianCnic', e.target.value)}
                  placeholder="35202-1234567-1"
                  className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#526071] mb-1">
                  Occupation
                </label>
                <input
                  type="text"
                  value={values.guardianOccupation}
                  onChange={(e) => set('guardianOccupation', e.target.value)}
                  placeholder="e.g. Teacher, Business"
                  className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#526071] mb-1">Education</label>
                <input
                  type="text"
                  value={values.guardianEducation}
                  onChange={(e) => set('guardianEducation', e.target.value)}
                  placeholder="Optional"
                  className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#526071] mb-1">
                  {relLabel} Caste
                </label>
                <input
                  type="text"
                  value={values.guardianCaste}
                  onChange={(e) => set('guardianCaste', e.target.value)}
                  placeholder="Optional"
                  className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#526071] mb-1">
                  Mother Tongue
                </label>
                <input
                  type="text"
                  value={values.guardianMotherTongue}
                  onChange={(e) => set('guardianMotherTongue', e.target.value)}
                  placeholder="Optional"
                  className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#526071] mb-1">
                  {relLabel} Address
                </label>
                <input
                  type="text"
                  value={values.guardianAddress}
                  onChange={(e) => set('guardianAddress', e.target.value)}
                  placeholder="If different from student"
                  className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
                />
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
