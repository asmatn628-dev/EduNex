import type { ClassSection, FeeInvoice, StudentRecord } from '../types/school';
import { getCanonicalPhoneKey, phonesMatch } from './credentials.ts';

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

export function formatMonthLabel(yearMonth: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(String(yearMonth || '').trim());
  if (!match) return yearMonth || 'Current Month';
  const year = match[1];
  const idx = Number(match[2]) - 1;
  return idx >= 0 && idx < 12 ? `${MONTH_NAMES[idx]} ${year}` : yearMonth;
}

export function getFeeDiscount(inv: Pick<FeeInvoice, 'discount' | 'amountDue'>): number {
  const due = Math.max(0, Number(inv.amountDue) || 0);
  const raw = Math.max(0, Number(inv.discount) || 0);
  return Math.min(due, Math.round(raw));
}

export function getFeeNetDue(inv: Pick<FeeInvoice, 'amountDue' | 'discount'>): number {
  const due = Math.max(0, Math.round(Number(inv.amountDue) || 0));
  return Math.max(0, due - getFeeDiscount(inv));
}

export function getFeeRemaining(
  inv: Pick<FeeInvoice, 'amountDue' | 'discount' | 'amountPaid'>
): number {
  const netDue = getFeeNetDue(inv);
  const paid = Math.max(0, Math.round(Number(inv.amountPaid) || 0));
  return Math.max(0, netDue - paid);
}

export function computeFeeStatus(
  inv: Pick<FeeInvoice, 'amountDue' | 'discount' | 'amountPaid' | 'dueDate' | 'status'>,
  todayIso: string = new Date().toISOString().slice(0, 10)
): FeeInvoice['status'] {
  const netDue = getFeeNetDue(inv);
  const paid = Math.max(0, Math.round(Number(inv.amountPaid) || 0));
  if (netDue <= 0 || paid >= netDue) return 'paid';
  if (paid > 0) return 'partial';
  if (inv.dueDate && inv.dueDate < todayIso) return 'overdue';
  return inv.status === 'overdue' ? 'overdue' : 'unpaid';
}

export function isFeeWaived(
  inv: Pick<FeeInvoice, 'waived' | 'amountDue' | 'amountPaid' | 'status'>
): boolean {
  return Boolean(inv.waived) || (Number(inv.amountDue) <= 0 && Number(inv.amountPaid) <= 0 && inv.status === 'paid');
}

export function applyFeeRevocation(
  inv: FeeInvoice,
  options: {
    mode: 'waive' | 'revoke_payment';
    reason?: string;
    todayIso?: string;
  }
): FeeInvoice {
  const todayIso = options.todayIso || new Date().toISOString().slice(0, 10);
  const cleanReason = String(options.reason || '').trim().slice(0, 180);
  const {
    receiptNo: _receiptNo,
    paymentMethod: _paymentMethod,
    paidBy: _paidBy,
    recordedBy: _recordedBy,
    paidAt: _paidAt,
    waived: _prevWaived,
    waivedReason: _prevWaivedReason,
    ...base
  } = inv;

  if (options.mode === 'waive') {
    return {
      ...base,
      amountDue: 0,
      discount: 0,
      amountPaid: 0,
      status: 'paid',
      waived: true,
      ...(cleanReason
        ? { waivedReason: cleanReason, paymentNote: cleanReason }
        : inv.waivedReason
        ? { waivedReason: inv.waivedReason }
        : {}),
    };
  }

  const nextStatus = computeFeeStatus(
    {
      amountDue: base.amountDue,
      discount: base.discount,
      amountPaid: 0,
      dueDate: base.dueDate,
      status: 'unpaid',
    },
    todayIso
  );

  return {
    ...base,
    amountPaid: 0,
    status: nextStatus,
    ...(cleanReason ? { paymentNote: cleanReason } : {}),
  };
}

export function buildMonthlyFeeInvoiceId(studentId: string, month: string): string {
  const safeStu = String(studentId || '').replace(/[^a-zA-Z0-9_-]/g, '_');
  const safeMonth = String(month || '').replace(/[^0-9-]/g, '');
  return `fee-m-${safeStu}-${safeMonth}`;
}

export function getDefaultMonthlyDueDate(month: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(String(month || '').trim());
  if (!match) {
    return new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);
  }
  return `${match[1]}-${match[2]}-10`;
}

export function extractInvoiceMonth(inv: Pick<FeeInvoice, 'month' | 'dueDate'>): string {
  if (inv.month && /^\d{4}-\d{2}$/.test(inv.month)) return inv.month;
  if (inv.dueDate && /^\d{4}-\d{2}/.test(inv.dueDate)) return inv.dueDate.slice(0, 7);
  return '';
}

export function buildMonthlyFeeForStudent(params: {
  instituteId: string;
  student: StudentRecord;
  month: string;
  dueDate?: string;
  todayIso?: string;
  overrideAmount?: number;
  title?: string;
  term?: string;
}): FeeInvoice | null {
  const { instituteId, student, month, todayIso = new Date().toISOString().slice(0, 10) } = params;
  const amount = Math.round(
    params.overrideAmount !== undefined ? Number(params.overrideAmount) : Number(student.monthlyFee || 0)
  );
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const dueDate = params.dueDate || getDefaultMonthlyDueDate(month);
  const label = formatMonthLabel(month);
  const familyKey = getCanonicalPhoneKey(student.guardianPhone) || undefined;
  const status: FeeInvoice['status'] = dueDate < todayIso ? 'overdue' : 'unpaid';
  return {
    id: buildMonthlyFeeInvoiceId(student.id, month),
    instituteId,
    studentId: student.id,
    classId: student.classId,
    title: params.title || `Monthly Fee — ${label}`,
    term: params.term || label,
    amountDue: amount,
    discount: 0,
    amountPaid: 0,
    dueDate,
    status,
    month,
    ...(familyKey ? { familyKey } : {}),
  };
}

export function planMonthlyFeeInvoices(params: {
  instituteId: string;
  students: StudentRecord[];
  existingFees: FeeInvoice[];
  month: string;
  dueDate?: string;
  todayIso?: string;
  studentIds?: string[];
}): FeeInvoice[] {
  const {
    instituteId,
    students,
    existingFees,
    month,
    dueDate,
    todayIso = new Date().toISOString().slice(0, 10),
    studentIds,
  } = params;
  const allowedIds = studentIds ? new Set(studentIds) : null;
  const existingForMonth = new Set<string>();
  const existingIds = new Set<string>();

  for (const inv of existingFees) {
    existingIds.add(inv.id);
    if (inv.month === month) {
      existingForMonth.add(inv.studentId);
    } else if (
      inv.id === buildMonthlyFeeInvoiceId(inv.studentId, month) ||
      (extractInvoiceMonth(inv) === month && /monthly/i.test(inv.title || ''))
    ) {
      existingForMonth.add(inv.studentId);
    }
  }

  const created: FeeInvoice[] = [];
  for (const stu of students) {
    if (stu.status === 'inactive') continue;
    if (allowedIds && !allowedIds.has(stu.id)) continue;
    if (existingForMonth.has(stu.id)) continue;
    const inv = buildMonthlyFeeForStudent({
      instituteId,
      student: stu,
      month,
      dueDate,
      todayIso,
    });
    if (!inv || existingIds.has(inv.id)) continue;
    created.push(inv);
  }
  return created;
}

export interface FamilyGroup {
  familyKey: string;
  guardianName: string;
  guardianPhone: string;
  guardianEmail: string;
  students: StudentRecord[];
  classLabels: string[];
  totalMonthlyFee: number;
}

export function groupStudentsByFamily(
  students: StudentRecord[],
  classes: ClassSection[]
): FamilyGroup[] {
  const classMap = new Map(classes.map((c) => [c.id, c]));
  const groups = new Map<string, FamilyGroup>();

  for (const stu of students) {
    if (stu.status === 'inactive') continue;
    const key = getCanonicalPhoneKey(stu.guardianPhone);
    if (!key) continue;
    let group = groups.get(key);
    if (!group) {
      group = {
        familyKey: key,
        guardianName: stu.guardianName || 'Parent',
        guardianPhone: stu.guardianPhone,
        guardianEmail: stu.guardianEmail || '',
        students: [],
        classLabels: [],
        totalMonthlyFee: 0,
      };
      groups.set(key, group);
    }
    group.students.push(stu);
    if (!group.guardianName && stu.guardianName) group.guardianName = stu.guardianName;
    if (!group.guardianEmail && stu.guardianEmail) group.guardianEmail = stu.guardianEmail;
    const cls = classMap.get(stu.classId);
    const label = cls ? `${cls.gradeLevel || cls.name}${cls.section ? ` - ${cls.section}` : ''}` : stu.section;
    if (label && !group.classLabels.includes(label)) {
      group.classLabels.push(label);
    }
    group.totalMonthlyFee += Math.max(0, Number(stu.monthlyFee) || 0);
  }

  return Array.from(groups.values()).sort((a, b) => {
    if (b.students.length !== a.students.length) return b.students.length - a.students.length;
    return a.guardianName.localeCompare(b.guardianName);
  });
}

export interface ParentLookupMatch {
  guardianRelation?: StudentRecord['guardianRelation'];
  guardianName: string;
  guardianPhone: string;
  guardianEmail: string;
  guardianCnic?: string;
  guardianOccupation?: string;
  guardianEducation?: string;
  guardianCaste?: string;
  guardianMotherTongue?: string;
  guardianAddress?: string;
  address?: string;
  siblingNames: string[];
  matchedStudentCount: number;
  otherInstituteCount?: number;
  passwordAlreadySet?: boolean;
}

export function findMatchingParentInStudents(
  students: StudentRecord[],
  phone: string,
  excludeStudentId?: string
): ParentLookupMatch | null {
  const key = getCanonicalPhoneKey(phone);
  if (!key || key.length < 7) return null;

  const matched = students.filter(
    (s) => s.id !== excludeStudentId && phonesMatch(s.guardianPhone, phone)
  );
  if (matched.length === 0) return null;

  const pick = <K extends keyof StudentRecord>(field: K): StudentRecord[K] | undefined => {
    for (const s of matched) {
      const val = s[field];
      if (typeof val === 'string' ? val.trim().length > 0 : Boolean(val)) {
        return val;
      }
    }
    return undefined;
  };

  return {
    guardianRelation: pick('guardianRelation'),
    guardianName: String(pick('guardianName') || '').trim(),
    guardianPhone: String(pick('guardianPhone') || phone).trim(),
    guardianEmail: String(pick('guardianEmail') || '').trim(),
    guardianCnic: pick('guardianCnic'),
    guardianOccupation: pick('guardianOccupation'),
    guardianEducation: pick('guardianEducation'),
    guardianCaste: pick('guardianCaste'),
    guardianMotherTongue: pick('guardianMotherTongue'),
    guardianAddress: pick('guardianAddress'),
    address: pick('address'),
    siblingNames: matched.map((s) => s.fullName).filter(Boolean),
    matchedStudentCount: matched.length,
  };
}

export interface AllocatedInvoiceUpdate {
  invoiceId: string;
  studentId: string;
  addedDiscount: number;
  addedPayment: number;
  nextDiscount: number;
  nextAmountPaid: number;
  nextStatus: FeeInvoice['status'];
}

export function allocateFamilyPayment(params: {
  invoices: FeeInvoice[];
  totalPayment: number;
  totalDiscount: number;
  todayIso?: string;
}): AllocatedInvoiceUpdate[] {
  const { invoices, todayIso = new Date().toISOString().slice(0, 10) } = params;
  let remainingDiscount = Math.max(0, Math.round(Number(params.totalDiscount) || 0));
  let remainingPayment = Math.max(0, Math.round(Number(params.totalPayment) || 0));

  const ordered = [...invoices]
    .filter((inv) => getFeeRemaining(inv) > 0)
    .sort((a, b) => (a.dueDate || '').localeCompare(b.dueDate || '') || a.id.localeCompare(b.id));

  const updates: AllocatedInvoiceUpdate[] = [];

  for (const inv of ordered) {
    if (remainingDiscount <= 0 && remainingPayment <= 0) break;
    const currentRem = getFeeRemaining(inv);
    const applyDiscount = Math.min(currentRem, remainingDiscount);
    const remAfterDiscount = currentRem - applyDiscount;
    const applyPayment = Math.min(remAfterDiscount, remainingPayment);

    remainingDiscount -= applyDiscount;
    remainingPayment -= applyPayment;

    const nextDiscount = getFeeDiscount(inv) + applyDiscount;
    const nextAmountPaid = Math.max(0, Math.round(Number(inv.amountPaid) || 0)) + applyPayment;
    const nextStatus = computeFeeStatus(
      { ...inv, discount: nextDiscount, amountPaid: nextAmountPaid },
      todayIso
    );

    if (applyDiscount > 0 || applyPayment > 0) {
      updates.push({
        invoiceId: inv.id,
        studentId: inv.studentId,
        addedDiscount: applyDiscount,
        addedPayment: applyPayment,
        nextDiscount,
        nextAmountPaid,
        nextStatus,
      });
    }
  }

  return updates;
}
