import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  Building2,
  CalendarPlus,
  CheckCircle2,
  Download,
  Edit3,
  FileDown,
  MessageCircle,
  Plus,
  ReceiptText,
  RotateCcw,
  Search,
  ShieldOff,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type { FeeInvoice, InstituteBundle, UserRole } from '../types/school';
import { buildWhatsAppLink, formatCurrency } from '../utils/grading';
import { downloadCsv } from '../utils/csv';
import { getOrderedClassLabels } from '../utils/classLevels';
import { groupStudentsBySection } from '../utils/rollNo';
import {
  formatMonthLabel,
  getDefaultMonthlyDueDate,
  getFeeDiscount,
  getFeeNetDue,
  getFeeRemaining,
  groupStudentsByFamily,
  isFeeWaived,
  planMonthlyFeeInvoices,
} from '../utils/familyFees';
import { getCanonicalPhoneKey } from '../utils/credentials';
import { exportFeeLedgerPdf, exportFeeReceiptPdf } from '../services/pdfGenerator';
import type { PdfDesignSettings } from '../types/pdfTheme';
import { FormModal } from './FormModal';
import { PdfExportButton } from './PdfExportButton';
import { ReminderQueueModal } from './ReminderQueueModal';
import { buildFeeReminderQueue } from '../utils/reminders';
import type { QuickAddCreatedResult, QuickAddEntityMode } from './QuickAddEntityModal';

export interface RecordFeePaymentPayload {
  invoiceId: string;
  paymentAmount: number;
  paymentMethod: string;
  totalAmount?: number;
  discount?: number;
  paidBy?: string;
  paymentNote?: string;
  paidAt?: string;
}

export interface RecordFamilyFeePaymentPayload {
  familyKey: string;
  guardianPhone: string;
  paymentAmount: number;
  discount: number;
  paymentMethod: string;
  paidBy?: string;
  paymentNote?: string;
  paidAt?: string;
}

type LedgerViewMode = 'invoices' | 'families' | 'classes';
type LedgerSortMode = 'due-asc' | 'balance-desc' | 'student-asc' | 'status-urgent';

interface FeesModuleProps {
  bundle: InstituteBundle;
  effectiveRole: UserRole;
  focusedStudentId?: string;
  onSaveFee: (fee: Partial<FeeInvoice>) => void;
  onRecordPayment: (payload: RecordFeePaymentPayload) => void;
  onRevokeFee?: (payload: {
    id: string;
    mode: 'waive' | 'revoke_payment';
    reason?: string;
    label?: string;
  }) => void;
  onDeleteFee?: (payload: { id: string; label?: string }) => void;
  onGenerateMonthlyFees?: (payload: { month: string; dueDate: string }) => void;
  onIssueFamilyFees?: (payload: {
    familyKey: string;
    guardianPhone: string;
    month: string;
    dueDate: string;
  }) => void;
  onRecordFamilyPayment?: (payload: RecordFamilyFeePaymentPayload) => void;
  onOpenStudent?: (studentId: string) => void;
  onQuickAdd?: (
    mode: QuickAddEntityMode,
    options: {
      presetGradeLevel?: string;
      presetClassId?: string;
      onCreated: (res: QuickAddCreatedResult) => void;
    }
  ) => void;
}

function getInvoiceMonthKey(inv: FeeInvoice): string {
  if (inv.dueDate && /^\d{4}-\d{2}/.test(inv.dueDate)) {
    return inv.dueDate.slice(0, 7);
  }
  const termLower = (inv.term || '').trim().toLowerCase();
  const parsed = Date.parse(`1 ${termLower}`);
  if (Number.isFinite(parsed)) {
    return new Date(parsed).toISOString().slice(0, 7);
  }
  return '';
}

function getDueDayHint(dueDate: string, todayIso: string, remaining: number): { text: string; tone: string } | null {
  if (remaining <= 0 || !dueDate || !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) return null;
  const dueMs = Date.parse(`${dueDate}T00:00:00Z`);
  const todayMs = Date.parse(`${todayIso}T00:00:00Z`);
  const diffDays = Math.round((dueMs - todayMs) / 86_400_000);
  if (diffDays < 0) {
    const abs = Math.abs(diffDays);
    return { text: `${abs}d overdue`, tone: 'text-red-700' };
  }
  if (diffDays === 0) return { text: 'Due today', tone: 'text-amber-700' };
  if (diffDays <= 5) return { text: `In ${diffDays}d`, tone: 'text-amber-700' };
  return null;
}

function statusUrgencyRank(status: FeeInvoice['status']): number {
  switch (status) {
    case 'overdue':
      return 0;
    case 'partial':
      return 1;
    case 'unpaid':
      return 2;
    case 'paid':
    default:
      return 3;
  }
}

export const FeesModule: React.FC<FeesModuleProps> = ({
  bundle,
  effectiveRole,
  focusedStudentId,
  onSaveFee,
  onRecordPayment,
  onRevokeFee,
  onDeleteFee,
  onGenerateMonthlyFees,
  onIssueFamilyFees,
  onRecordFamilyPayment,
  onOpenStudent,
  onQuickAdd,
}) => {
  const isAdmin = effectiveRole === 'admin';
  const isTeacher = effectiveRole === 'teacher';
  const isStudent = effectiveRole === 'student';
  const isParent = effectiveRole === 'parent';
  const isSingleStudentPortal = isStudent || isParent;
  const canManageFees = isAdmin || isTeacher;
  const focusedStudent = useMemo(
    () => bundle.students.find((s) => s.id === focusedStudentId) || bundle.students[0] || null,
    [bundle.students, focusedStudentId]
  );
  const focusedClass = useMemo(
    () =>
      focusedStudent
        ? bundle.classes.find((c) => c.id === focusedStudent.classId) || null
        : bundle.classes[0] || null,
    [bundle.classes, focusedStudent]
  );
  const currentMonthIso = useMemo(() => new Date().toISOString().slice(0, 7), []);
  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);

  const [viewMode, setViewMode] = useState<LedgerViewMode>('invoices');
  const [filterStatus, setFilterStatus] = useState<'all' | FeeInvoice['status']>('all');
  const [filterGradeLevel, setFilterGradeLevel] = useState<string>('all');
  const [filterSectionId, setFilterSectionId] = useState<string>('all');
  const [filterMonth, setFilterMonth] = useState<string>('all');
  const [parentChildFilter, setParentChildFilter] = useState<string>('all');
  const [sortMode, setSortMode] = useState<LedgerSortMode>('status-urgent');
  const [searchQuery, setSearchQuery] = useState('');
  const [showAddInvoice, setShowAddInvoice] = useState(false);
  const [editingFeeId, setEditingFeeId] = useState<string | null>(null);
  const [editingAmountPaid, setEditingAmountPaid] = useState<number>(0);

  const getDefaultDueDate = () =>
    new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);

  const [studentId, setStudentId] = useState(focusedStudentId || bundle.students[0]?.id || '');
  React.useEffect(() => {
    if (focusedStudentId) setStudentId(focusedStudentId);
  }, [focusedStudentId]);
  const [title, setTitle] = useState(`Monthly Fee — ${formatMonthLabel(currentMonthIso)}`);
  const [term, setTerm] = useState(formatMonthLabel(currentMonthIso));
  const [amountDue, setAmountDue] = useState('1450');
  const [invoiceDiscount, setInvoiceDiscount] = useState('0');
  const [dueDate, setDueDate] = useState(getDefaultDueDate);

  // Single invoice payment state
  const [payingInvoiceId, setPayingInvoiceId] = useState<string | null>(null);
  const [payTotalAmount, setPayTotalAmount] = useState('');
  const [payDiscount, setPayDiscount] = useState('0');
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState('Cash');
  const [payPaidBy, setPayPaidBy] = useState('');
  const [payDate, setPayDate] = useState(todayIso);
  const [payNote, setPayNote] = useState('');

  // Auto monthly fee modal state
  const [showMonthlyModal, setShowMonthlyModal] = useState(false);
  const [genMonth, setGenMonth] = useState(currentMonthIso);
  const [genDueDate, setGenDueDate] = useState(() => getDefaultMonthlyDueDate(currentMonthIso));

  // Family fee state
  const [familySearch, setFamilySearch] = useState('');
  const [familyFilterPendingOnly, setFamilyFilterPendingOnly] = useState(false);
  const [payingFamilyKey, setPayingFamilyKey] = useState<string | null>(null);
  const [famPayDiscount, setFamPayDiscount] = useState('0');
  const [famPayAmount, setFamPayAmount] = useState('');
  const [famPayMethod, setFamPayMethod] = useState('Cash');
  const [famPaidBy, setFamPaidBy] = useState('');
  const [famPayDate, setFamPayDate] = useState(todayIso);
  const [famPayNote, setFamPayNote] = useState('');

  const [showReminders, setShowReminders] = useState(false);

  const orderedClasses = useMemo(
    () => getOrderedClassLabels(bundle.institute.classCatalog, bundle.classes),
    [bundle.institute.classCatalog, bundle.classes]
  );

  const sectionOptions = useMemo(() => {
    if (filterGradeLevel === 'all') return bundle.classes;
    const g = filterGradeLevel.trim().toLowerCase();
    return bundle.classes.filter((c) => (c.gradeLevel || '').trim().toLowerCase() === g);
  }, [bundle.classes, filterGradeLevel]);

  const studentById = useMemo(
    () => new Map(bundle.students.map((s) => [s.id, s])),
    [bundle.students]
  );

  const classById = useMemo(
    () => new Map(bundle.classes.map((c) => [c.id, c])),
    [bundle.classes]
  );

  const availableMonths = useMemo(() => {
    const keys = new Set<string>([currentMonthIso]);
    for (const inv of bundle.fees) {
      const m = getInvoiceMonthKey(inv);
      if (m) keys.add(m);
    }
    return Array.from(keys).sort((a, b) => b.localeCompare(a));
  }, [bundle.fees, currentMonthIso]);

  const activeParentChildFilter = useMemo(() => {
    if (!isParent || parentChildFilter === 'all') return 'all';
    return bundle.students.some((s) => s.id === parentChildFilter) ? parentChildFilter : 'all';
  }, [isParent, parentChildFilter, bundle.students]);

  const scopedInvoices = useMemo(() => {
    return bundle.fees.filter((f) => {
      if (filterMonth !== 'all' && getInvoiceMonthKey(f) !== filterMonth) {
        return false;
      }
      if (isStudent) {
        return focusedStudent ? f.studentId === focusedStudent.id : true;
      }
      if (isParent) {
        if (activeParentChildFilter !== 'all') {
          return f.studentId === activeParentChildFilter;
        }
        return true;
      }
      if (filterGradeLevel === 'all' && filterSectionId === 'all') {
        return true;
      }
      const stu = studentById.get(f.studentId);
      if (!stu) return false;
      if (filterSectionId !== 'all') {
        return stu.classId === filterSectionId;
      }
      const gradeNeedle = filterGradeLevel.trim().toLowerCase();
      const cls = classById.get(stu.classId);
      return (cls?.gradeLevel || '').trim().toLowerCase() === gradeNeedle;
    });
  }, [bundle.fees, filterMonth, isStudent, isParent, activeParentChildFilter, focusedStudent, filterGradeLevel, filterSectionId, studentById, classById]);

  const feeReminderItems = useMemo(
    () => (canManageFees ? buildFeeReminderQueue(bundle, { invoiceFilter: scopedInvoices }) : []),
    [bundle, scopedInvoices, canManageFees]
  );

  const statusCounts = useMemo(() => {
    const counts = {
      all: scopedInvoices.length,
      paid: 0,
      partial: 0,
      unpaid: 0,
      overdue: 0,
    };
    for (const f of scopedInvoices) {
      counts[f.status] = (counts[f.status] || 0) + 1;
    }
    return counts;
  }, [scopedInvoices]);

  const filteredInvoices = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const matched = scopedInvoices.filter((f) => {
      if (filterStatus !== 'all' && f.status !== filterStatus) return false;
      if (q) {
        const stu = studentById.get(f.studentId);
        const cls = stu ? classById.get(stu.classId) : undefined;
        const match =
          f.title.toLowerCase().includes(q) ||
          f.term.toLowerCase().includes(q) ||
          (stu?.fullName || '').toLowerCase().includes(q) ||
          (stu?.admissionNo || '').toLowerCase().includes(q) ||
          (stu?.rollNo || '').toLowerCase().includes(q) ||
          (stu?.guardianName || '').toLowerCase().includes(q) ||
          (stu?.guardianPhone || '').toLowerCase().includes(q) ||
          (cls?.name || '').toLowerCase().includes(q) ||
          (cls?.gradeLevel || '').toLowerCase().includes(q) ||
          (cls?.section || '').toLowerCase().includes(q);
        if (!match) return false;
      }
      return true;
    });

    return matched.sort((a, b) => {
      if (sortMode === 'balance-desc') {
        const diff = getFeeRemaining(b) - getFeeRemaining(a);
        if (diff !== 0) return diff;
      } else if (sortMode === 'due-asc') {
        const diff = (a.dueDate || '').localeCompare(b.dueDate || '');
        if (diff !== 0) return diff;
      } else if (sortMode === 'student-asc') {
        const sa = studentById.get(a.studentId)?.fullName || '';
        const sb = studentById.get(b.studentId)?.fullName || '';
        const diff = sa.localeCompare(sb);
        if (diff !== 0) return diff;
      } else {
        const diff = statusUrgencyRank(a.status) - statusUrgencyRank(b.status);
        if (diff !== 0) return diff;
        const remDiff = getFeeRemaining(b) - getFeeRemaining(a);
        if (remDiff !== 0) return remDiff;
      }
      return (a.dueDate || '').localeCompare(b.dueDate || '');
    });
  }, [scopedInvoices, studentById, classById, filterStatus, searchQuery, sortMode]);

  const filteredTotals = useMemo(() => {
    const netBilled = filteredInvoices.reduce((a, f) => a + getFeeNetDue(f), 0);
    const paid = filteredInvoices.reduce((a, f) => a + Math.max(0, Number(f.amountPaid) || 0), 0);
    const remaining = filteredInvoices.reduce((a, f) => a + getFeeRemaining(f), 0);
    return { netBilled, paid, remaining };
  }, [filteredInvoices]);

  const totalBilledRaw = scopedInvoices.reduce((a, f) => a + Math.max(0, Number(f.amountDue) || 0), 0);
  const totalDiscounts = scopedInvoices.reduce((a, f) => a + getFeeDiscount(f), 0);
  const totalDue = Math.max(0, totalBilledRaw - totalDiscounts);
  const totalPaid = scopedInvoices.reduce((a, f) => a + Math.max(0, Number(f.amountPaid) || 0), 0);
  const totalOutstanding = scopedInvoices.reduce((a, f) => a + getFeeRemaining(f), 0);
  const collectionPct = totalDue > 0 ? Math.min(100, Math.round((totalPaid / totalDue) * 100)) : 0;
  const overdueCount = statusCounts.overdue;
  const hasScopeFilter = filterGradeLevel !== 'all' || filterSectionId !== 'all' || filterMonth !== 'all';

  const missingCurrentMonthPlan = useMemo(
    () =>
      canManageFees
        ? planMonthlyFeeInvoices({
            instituteId: bundle.institute.id,
            students: bundle.students,
            existingFees: bundle.fees,
            month: currentMonthIso,
          })
        : [],
    [canManageFees, bundle.institute.id, bundle.students, bundle.fees, currentMonthIso]
  );

  const modalMonthPlan = useMemo(
    () =>
      planMonthlyFeeInvoices({
        instituteId: bundle.institute.id,
        students: bundle.students,
        existingFees: bundle.fees,
        month: genMonth,
        dueDate: genDueDate,
      }),
    [bundle.institute.id, bundle.students, bundle.fees, genMonth, genDueDate]
  );

  const modalMonthTotal = useMemo(
    () => modalMonthPlan.reduce((sum, inv) => sum + inv.amountDue, 0),
    [modalMonthPlan]
  );

  const familyGroups = useMemo(() => {
    const groups = groupStudentsByFamily(bundle.students, bundle.classes);
    return groups
      .map((g) => {
        const stuIds = new Set(g.students.map((s) => s.id));
        const invs = bundle.fees.filter(
          (f) => stuIds.has(f.studentId) && (filterMonth === 'all' || getInvoiceMonthKey(f) === filterMonth)
        );
        const remaining = invs.reduce((sum, f) => sum + getFeeRemaining(f), 0);
        const billed = invs.reduce((sum, f) => sum + getFeeNetDue(f), 0);
        const paid = invs.reduce((sum, f) => sum + Math.max(0, Number(f.amountPaid) || 0), 0);
        const overdueInvs = invs.filter((f) => f.status === 'overdue').length;
        const missingCount = planMonthlyFeeInvoices({
          instituteId: bundle.institute.id,
          students: g.students,
          existingFees: bundle.fees,
          month: currentMonthIso,
        }).length;
        return { ...g, invoices: invs, remaining, billed, paid, overdueInvs, missingCount };
      })
      .sort((a, b) => b.remaining - a.remaining);
  }, [bundle.students, bundle.classes, bundle.fees, bundle.institute.id, currentMonthIso, filterMonth]);

  const filteredFamilyGroups = useMemo(() => {
    const q = familySearch.trim().toLowerCase();
    return familyGroups.filter((g) => {
      if (familyFilterPendingOnly && g.remaining <= 0) return false;
      if (!q) return true;
      return (
        g.guardianName.toLowerCase().includes(q) ||
        g.guardianPhone.toLowerCase().includes(q) ||
        g.students.some((s) => s.fullName.toLowerCase().includes(q))
      );
    });
  }, [familyGroups, familySearch, familyFilterPendingOnly]);

  const classFeeSummaries = useMemo(() => {
    return bundle.classes.map((cls) => {
      const students = bundle.students.filter((s) => s.classId === cls.id);
      const stuIds = new Set(students.map((s) => s.id));
      const invs = bundle.fees.filter(
        (f) => stuIds.has(f.studentId) && (filterMonth === 'all' || getInvoiceMonthKey(f) === filterMonth)
      );
      const billed = invs.reduce((sum, f) => sum + getFeeNetDue(f), 0);
      const paid = invs.reduce((sum, f) => sum + Math.max(0, Number(f.amountPaid) || 0), 0);
      const remaining = invs.reduce((sum, f) => sum + getFeeRemaining(f), 0);
      const overdue = invs.filter((f) => f.status === 'overdue').length;
      const pct = billed > 0 ? Math.min(100, Math.round((paid / billed) * 100)) : 0;
      return {
        cls,
        studentCount: students.length,
        invoiceCount: invs.length,
        billed,
        paid,
        remaining,
        overdue,
        pct,
      };
    });
  }, [bundle.classes, bundle.students, bundle.fees, filterMonth]);

  const parentChildSummaries = useMemo(() => {
    if (!isParent) return [];
    return bundle.students.map((stu) => {
      const cls = classById.get(stu.classId) || null;
      const invs = bundle.fees.filter(
        (f) => f.studentId === stu.id && (filterMonth === 'all' || getInvoiceMonthKey(f) === filterMonth)
      );
      const billed = invs.reduce((sum, f) => sum + getFeeNetDue(f), 0);
      const paid = invs.reduce((sum, f) => sum + Math.max(0, Number(f.amountPaid) || 0), 0);
      const remaining = invs.reduce((sum, f) => sum + getFeeRemaining(f), 0);
      const overdue = invs.filter((f) => f.status === 'overdue').length;
      const pct = billed > 0 ? Math.min(100, Math.round((paid / billed) * 100)) : 0;
      return {
        student: stu,
        cls,
        invoiceCount: invs.length,
        billed,
        paid,
        remaining,
        overdue,
        pct,
      };
    });
  }, [isParent, bundle.students, bundle.fees, classById, filterMonth]);

  const activePayingFamily = payingFamilyKey
    ? familyGroups.find((g) => g.familyKey === payingFamilyKey) || null
    : null;

  const activeScopeLabel = useMemo(() => {
    const parts: string[] = [];
    if (filterSectionId !== 'all') {
      const cls = classById.get(filterSectionId);
      parts.push(cls ? `${cls.gradeLevel} — Sec ${cls.section}` : 'Selected Section');
    } else if (filterGradeLevel !== 'all') {
      parts.push(filterGradeLevel);
    } else {
      parts.push('All Classes & Sections');
    }
    if (filterMonth !== 'all') {
      parts.push(formatMonthLabel(filterMonth));
    }
    return parts.join(' · ');
  }, [filterGradeLevel, filterSectionId, filterMonth, classById]);

  const payingInvoice = payingInvoiceId
    ? bundle.fees.find((f) => f.id === payingInvoiceId) || null
    : null;
  const payingStudent = payingInvoice ? studentById.get(payingInvoice.studentId) || null : null;
  const editingInvoice = editingFeeId
    ? bundle.fees.find((f) => f.id === editingFeeId) || null
    : null;
  const editingStudent = editingInvoice ? studentById.get(editingInvoice.studentId) || null : null;

  // Live payment math inside Pay modal
  const draftTotalAmount = Math.max(0, Math.round(Number(payTotalAmount) || 0));
  const draftDiscount = Math.min(draftTotalAmount, Math.max(0, Math.round(Number(payDiscount) || 0)));
  const draftNetDue = Math.max(0, draftTotalAmount - draftDiscount);
  const draftPrevPaid = Math.max(0, Math.round(Number(payingInvoice?.amountPaid) || 0));
  const draftDueNow = Math.max(0, draftNetDue - draftPrevPaid);
  const draftPayingNow = Math.max(0, Math.round(Number(payAmount) || 0));
  const draftRemainingAfter = Math.max(0, draftDueNow - draftPayingNow);

  const openPayModal = (inv: FeeInvoice) => {
    const stu = studentById.get(inv.studentId);
    const rem = getFeeRemaining(inv);
    setPayingInvoiceId(inv.id);
    setPayTotalAmount(String(inv.amountDue));
    setPayDiscount(String(getFeeDiscount(inv)));
    setPayAmount(String(rem));
    setPayMethod(inv.paymentMethod || 'Cash');
    setPayPaidBy(inv.paidBy || stu?.guardianName || stu?.fullName || '');
    setPayDate(todayIso);
    setPayNote(inv.paymentNote || '');
  };

  const openCreateInvoice = () => {
    setEditingFeeId(null);
    setEditingAmountPaid(0);
    const defaultStu =
      (filterSectionId !== 'all'
        ? bundle.students.find((s) => s.classId === filterSectionId)
        : filterGradeLevel !== 'all'
          ? bundle.students.find(
              (s) =>
                (classById.get(s.classId)?.gradeLevel || '').trim().toLowerCase() ===
                filterGradeLevel.trim().toLowerCase()
            )
          : undefined) || bundle.students[0];
    setStudentId(defaultStu?.id || '');
    const baseMonth = filterMonth !== 'all' ? filterMonth : currentMonthIso;
    setTitle(`Monthly Fee — ${formatMonthLabel(baseMonth)}`);
    setTerm(formatMonthLabel(baseMonth));
    setAmountDue(
      defaultStu?.monthlyFee && defaultStu.monthlyFee > 0
        ? String(defaultStu.monthlyFee)
        : '1450'
    );
    setInvoiceDiscount('0');
    setDueDate(getDefaultDueDate());
    setShowAddInvoice(true);
  };

  const openEditInvoice = (inv: FeeInvoice) => {
    setEditingFeeId(inv.id);
    setEditingAmountPaid(inv.amountPaid);
    setStudentId(inv.studentId);
    setTitle(inv.title);
    setTerm(inv.term || formatMonthLabel(currentMonthIso));
    setAmountDue(String(inv.amountDue));
    setInvoiceDiscount(String(getFeeDiscount(inv)));
    setDueDate(inv.dueDate);
    setShowAddInvoice(true);
  };

  const handleCreateInvoice = (e: React.FormEvent) => {
    e.preventDefault();
    if (!studentId || !title.trim()) return;
    const due = Math.max(0, Math.round(Number(amountDue) || 0));
    const disc = getFeeDiscount({ amountDue: due, discount: Number(invoiceDiscount) || 0 });
    const netDue = Math.max(0, due - disc);
    const paid = editingFeeId ? Math.min(netDue, editingAmountPaid) : 0;
    const nextStatus: FeeInvoice['status'] =
      paid >= netDue ? 'paid' : paid > 0 ? 'partial' : dueDate < todayIso ? 'overdue' : 'unpaid';
    const stu = studentById.get(studentId);
    onSaveFee({
      id: editingFeeId || undefined,
      studentId,
      title: title.trim(),
      term: term.trim() || formatMonthLabel(currentMonthIso),
      amountDue: due,
      discount: disc,
      amountPaid: paid,
      dueDate,
      status: nextStatus,
      waived: due === 0 && paid === 0 ? true : undefined,
      familyKey: getCanonicalPhoneKey(stu?.guardianPhone) || undefined,
    });
    setEditingFeeId(null);
    setShowAddInvoice(false);
  };

  const handleConfirmPayment = (e: React.FormEvent) => {
    e.preventDefault();
    if (!payingInvoiceId) return;
    onRecordPayment({
      invoiceId: payingInvoiceId,
      totalAmount: draftTotalAmount,
      discount: draftDiscount,
      paymentAmount: Math.min(draftDueNow, draftPayingNow),
      paymentMethod: payMethod,
      paidBy: payPaidBy.trim() || undefined,
      paidAt: payDate || todayIso,
      paymentNote: payNote.trim() || undefined,
    });
    setPayingInvoiceId(null);
    setPayAmount('');
    setPayNote('');
  };

  const handleConfirmFamilyPayment = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePayingFamily || !onRecordFamilyPayment) return;
    const disc = Math.max(0, Math.round(Number(famPayDiscount) || 0));
    const amt = Math.max(0, Math.round(Number(famPayAmount) || 0));
    if (disc <= 0 && amt <= 0) return;
    onRecordFamilyPayment({
      familyKey: activePayingFamily.familyKey,
      guardianPhone: activePayingFamily.guardianPhone,
      discount: disc,
      paymentAmount: amt,
      paymentMethod: famPayMethod,
      paidBy: famPaidBy.trim() || activePayingFamily.guardianName || undefined,
      paidAt: famPayDate || todayIso,
      paymentNote: famPayNote.trim() || undefined,
    });
    setPayingFamilyKey(null);
    setFamPayAmount('');
    setFamPayDiscount('0');
    setFamPayNote('');
  };

  const handleExportCsv = () => {
    const rows = filteredInvoices.map((inv) => {
      const stu = bundle.students.find((s) => s.id === inv.studentId);
      const disc = getFeeDiscount(inv);
      return [
        stu?.admissionNo || '',
        stu?.fullName || 'Student',
        stu?.guardianName || '',
        stu?.guardianPhone || '',
        inv.title,
        inv.term,
        inv.dueDate,
        inv.amountDue,
        disc,
        inv.amountPaid,
        getFeeRemaining(inv),
        inv.status,
        inv.paidBy || '',
        inv.paymentMethod || '',
        inv.paidAt || '',
        inv.recordedBy || '',
      ];
    });
    downloadCsv(
      `${bundle.institute.code.toLowerCase()}-fee-ledger`,
      [
        'Admission No',
        'Student',
        'Parent',
        'Parent Phone',
        'Invoice',
        'Term',
        'Due Date',
        'Total Amount',
        'Discount',
        'Paid',
        'Remaining',
        'Status',
        'Paid By',
        'Method',
        'Paid Date',
        'Recorded By',
      ],
      rows
    );
  };

  const handleExportPdf = (designOverride?: PdfDesignSettings) => {
    const billed = filteredInvoices.reduce((a, f) => a + getFeeNetDue(f), 0);
    const collected = filteredInvoices.reduce((a, f) => a + f.amountPaid, 0);
    const scopeLabel = isParent
      ? activeParentChildFilter === 'all'
        ? `All Children (${bundle.students.length})${filterMonth !== 'all' ? ` · ${formatMonthLabel(filterMonth)}` : ''}`
        : `${studentById.get(activeParentChildFilter)?.fullName || 'Student'}${filterMonth !== 'all' ? ` · ${formatMonthLabel(filterMonth)}` : ''}`
      : isStudent
      ? `${focusedStudent?.fullName || 'Student'}${filterMonth !== 'all' ? ` · ${formatMonthLabel(filterMonth)}` : ''}`
      : activeScopeLabel;
    exportFeeLedgerPdf({
      institute: bundle.institute,
      filterLabel: `${scopeLabel} · ${filterStatus === 'all' ? 'All Statuses' : `Status: ${filterStatus.toUpperCase()}`}`,
      totals: { billed, collected, outstanding: Math.max(0, billed - collected) },
      paidLabel: isSingleStudentPortal ? 'Paid' : 'Collected',
      rows: filteredInvoices.map((inv) => {
        const stu = bundle.students.find((s) => s.id === inv.studentId);
        return {
          admissionNo: stu?.admissionNo || '',
          studentName: stu?.fullName || 'Student',
          title: inv.title,
          term: inv.term,
          dueDate: inv.dueDate,
          amountDue: getFeeNetDue(inv),
          amountPaid: inv.amountPaid,
          status: inv.status,
        };
      }),
      designOverride,
    });
  };

  const resetAllFilters = () => {
    setFilterGradeLevel('all');
    setFilterSectionId('all');
    setFilterMonth('all');
    setFilterStatus('all');
    setSearchQuery('');
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-[#E5DFD3] pb-5">
        <div>
          <p className="text-xs text-[#526071]">
            {isTeacher
              ? `Assigned Class Fee Ledger · ${bundle.classes.map((c) => c.name).join(', ') || 'No assigned class yet'}`
              : isParent
              ? bundle.students.length > 1
                ? `Combined fee summary across all ${bundle.students.length} linked children`
                : `Student Fee Summary · ${focusedStudent?.fullName || 'Student'}${focusedClass ? ` · ${focusedClass.name}` : ''}`
              : isStudent
              ? `Personal Tuition Ledger · ${focusedClass?.name || 'My Class'}`
              : 'Tuition, Family Billing, Receipts & Reminders'}
          </p>
          <h1 className="mt-1 font-display text-2xl font-semibold text-[#1E293B]">
            {isTeacher
              ? 'My Class Fee Ledger'
              : isParent
              ? bundle.students.length > 1
                ? 'Family Fee Ledger'
                : `Fee Ledger · ${focusedStudent?.fullName || 'Student'}`
              : isStudent
              ? 'My Fee Ledger'
              : 'Fee Ledgers'}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canManageFees && onGenerateMonthlyFees && (
            <button
              type="button"
              onClick={() => {
                setGenMonth(currentMonthIso);
                setGenDueDate(getDefaultMonthlyDueDate(currentMonthIso));
                setShowMonthlyModal(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#1B4332]/25 bg-white hover:bg-[#F3EFE6] px-3.5 py-2 text-xs font-semibold text-[#1B4332] whitespace-nowrap min-h-[40px]"
            >
              <CalendarPlus className="w-3.5 h-3.5" />
              <span>
                Monthly Run{missingCurrentMonthPlan.length > 0 ? ` (${missingCurrentMonthPlan.length})` : ''}
              </span>
            </button>
          )}
          {canManageFees && feeReminderItems.length > 0 && (
            <button
              type="button"
              onClick={() => setShowReminders(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#1B4332]/25 bg-white hover:bg-[#F3EFE6] px-3.5 py-2 text-xs font-semibold text-[#1B4332] whitespace-nowrap min-h-[40px]"
            >
              <MessageCircle className="w-3.5 h-3.5" />
              <span>Reminders ({feeReminderItems.length})</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-3 py-2 text-xs font-semibold text-[#1E293B] whitespace-nowrap min-h-[40px]"
          >
            <Download className="w-3.5 h-3.5 text-[#1B4332]" />
            <span>CSV</span>
          </button>
          <PdfExportButton
            designerTitle="Fee Ledger Report"
            instituteName={bundle.institute.name}
            onExport={(active) => handleExportPdf(active)}
          />

          {canManageFees && bundle.students.length > 0 && (
            <button
              type="button"
              onClick={openCreateInvoice}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-4 py-2 text-xs font-semibold text-[#FAF8F4] whitespace-nowrap min-h-[40px]"
            >
              <Plus className="w-4 h-4" />
              <span>Issue Invoice</span>
            </button>
          )}
        </div>
      </div>

      {/* Missing Monthly Ledger Callout */}
      {canManageFees && onGenerateMonthlyFees && missingCurrentMonthPlan.length > 0 && (
        <div className="rounded-2xl border border-[#1B4332]/20 bg-[#1B4332]/[0.05] px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="text-[#1E293B]">
            <strong>{missingCurrentMonthPlan.length}</strong> active{' '}
            {missingCurrentMonthPlan.length === 1 ? 'student is' : 'students are'} missing a monthly fee ledger entry for{' '}
            <strong>{formatMonthLabel(currentMonthIso)}</strong>.
          </div>
          <button
            type="button"
            onClick={() =>
              onGenerateMonthlyFees({
                month: currentMonthIso,
                dueDate: getDefaultMonthlyDueDate(currentMonthIso),
              })
            }
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B4332] hover:bg-[#2D6A4F] px-3 py-1.5 text-xs font-semibold text-[#FAF8F4]"
          >
            <CalendarPlus className="w-3.5 h-3.5" />
            <span>Auto-Add All ({missingCurrentMonthPlan.length})</span>
          </button>
        </div>
      )}

      {/* KPI Summary */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="bg-white rounded-2xl border border-[#E5DFD3] p-4 sm:p-5 card-interactive">
          <div className="text-xs text-[#526071]">
            {isSingleStudentPortal ? 'Total Billed' : 'Net Billed'}
          </div>
          <div className="mt-1.5 font-mono text-xl sm:text-2xl font-semibold text-[#1E293B] tabular-nums">
            {formatCurrency(totalDue)}
          </div>
          {totalDiscounts > 0 ? (
            <div className="mt-1 text-[11px] text-[#526071] font-mono tabular-nums">
              Discounts: {formatCurrency(totalDiscounts)}
            </div>
          ) : isParent ? (
            <div className="mt-1 text-[11px] text-[#526071] font-mono tabular-nums">
              {scopedInvoices.length} {scopedInvoices.length === 1 ? 'invoice' : 'invoices'}
            </div>
          ) : null}
        </div>
        <div className="bg-white rounded-2xl border border-[#E5DFD3] p-4 sm:p-5 card-interactive">
          <div className="text-xs text-[#526071]">
            {isSingleStudentPortal ? 'Total Paid' : 'Collected'}
          </div>
          <div className="mt-1.5 font-mono text-xl sm:text-2xl font-semibold text-[#16A34A] tabular-nums">
            {formatCurrency(totalPaid)}
          </div>
          <div className="mt-1 text-[11px] text-[#526071] font-mono tabular-nums">
            {collectionPct}% {isSingleStudentPortal ? 'paid' : 'of billed'}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-[#E5DFD3] p-4 sm:p-5 card-interactive">
          <div className="text-xs text-[#526071]">
            {isSingleStudentPortal ? 'Pending to Pay' : 'Remaining Balance'}
          </div>
          <div className="mt-1.5 font-mono text-xl sm:text-2xl font-semibold text-amber-700 tabular-nums">
            {formatCurrency(totalOutstanding)}
          </div>
          <div className="mt-1 text-[11px] text-[#526071] font-mono tabular-nums">
            {statusCounts.partial + statusCounts.unpaid + statusCounts.overdue}{' '}
            {isSingleStudentPortal ? 'pending' : 'open'}{' '}
            {statusCounts.partial + statusCounts.unpaid + statusCounts.overdue === 1
              ? 'invoice'
              : 'invoices'}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-[#E5DFD3] p-4 sm:p-5 card-interactive">
          <div className="text-xs text-[#526071]">
            {isSingleStudentPortal ? 'Overdue' : 'Overdue Accounts'}
          </div>
          <div
            className={`mt-1.5 font-mono text-xl sm:text-2xl font-semibold tabular-nums ${
              overdueCount > 0 ? 'text-red-700' : isSingleStudentPortal ? 'text-[#16A34A]' : 'text-red-700'
            }`}
          >
            {overdueCount}
          </div>
          {canManageFees && familyGroups.length > 0 && (
            <div className="mt-1 text-[11px] text-[#526071] font-mono tabular-nums">
              {familyGroups.filter((g) => g.remaining > 0).length} families pending
            </div>
          )}
          {isSingleStudentPortal && (
            <div className="mt-1 text-[11px] text-[#526071]">
              {overdueCount > 0 ? 'Needs attention' : 'All caught up'}
            </div>
          )}
        </div>
      </div>

      {/* Progress Bar */}
      {totalDue > 0 && (
        <div className="bg-white rounded-2xl border border-[#E5DFD3] p-4 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-[#1E293B]">
              {isSingleStudentPortal ? 'Fee Payment Progress' : 'Fee Collection Progress'} ·{' '}
              {isParent
                ? activeParentChildFilter === 'all'
                  ? `All Children (${bundle.students.length})`
                  : studentById.get(activeParentChildFilter)?.fullName || 'Student'
                : isStudent
                ? focusedStudent?.fullName || 'My Ledger'
                : activeScopeLabel}
            </span>
            <span className="font-mono text-[#526071] tabular-nums">
              {collectionPct}% {isSingleStudentPortal ? 'paid' : 'collected'} (
              {formatCurrency(totalPaid)} of {formatCurrency(totalDue)})
            </span>
          </div>
          <div className="h-2.5 rounded-full bg-[#F3EFE6] overflow-hidden flex">
            <div
              className="h-full bg-[#1B4332] transition-all duration-300"
              style={{ width: `${collectionPct}%` }}
            />
          </div>
        </div>
      )}

      {/* Per-Child Fee Summary Cards (Parent Portal) */}
      {isParent && parentChildSummaries.length > 0 && (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-[#526071]">
              Fee Breakdown by Child ({parentChildSummaries.length})
            </h2>
            {activeParentChildFilter !== 'all' && (
              <button
                type="button"
                onClick={() => setParentChildFilter('all')}
                className="text-xs font-semibold text-[#1B4332] hover:underline"
              >
                Show all children
              </button>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {parentChildSummaries.map((item) => {
              const selected = activeParentChildFilter === item.student.id;
              return (
                <button
                  key={item.student.id}
                  type="button"
                  onClick={() =>
                    setParentChildFilter(selected ? 'all' : item.student.id)
                  }
                  className={`text-left rounded-2xl border p-4 transition-all space-y-3 ${
                    selected
                      ? 'border-[#1B4332] bg-[#1B4332]/[0.05] shadow-sm'
                      : 'border-[#E5DFD3] bg-white hover:border-[#1B4332]/40'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold text-sm text-[#1E293B] truncate">
                        {item.student.fullName}
                      </div>
                      <div className="text-[11px] text-[#526071] truncate">
                        {item.cls?.name || item.student.section}
                        {item.student.rollNo ? ` · Roll ${item.student.rollNo}` : ''}
                      </div>
                    </div>
                    <span
                      className={`text-[11px] font-semibold shrink-0 ${
                        item.overdue > 0
                          ? 'text-red-700'
                          : item.remaining > 0
                          ? 'text-amber-700'
                          : 'text-[#16A34A]'
                      }`}
                    >
                      {item.overdue > 0
                        ? `${item.overdue} overdue`
                        : item.remaining > 0
                        ? 'Pending'
                        : item.invoiceCount === 0
                        ? 'No invoices'
                        : 'All paid'}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-[11px] font-mono tabular-nums">
                    <div>
                      <div className="font-sans text-[10px] text-[#526071]">Billed</div>
                      <div className="font-semibold text-[#1E293B]">
                        {formatCurrency(item.billed)}
                      </div>
                    </div>
                    <div>
                      <div className="font-sans text-[10px] text-[#526071]">Paid</div>
                      <div className="font-semibold text-[#16A34A]">
                        {formatCurrency(item.paid)}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="font-sans text-[10px] text-[#526071]">Pending</div>
                      <div
                        className={`font-semibold ${
                          item.remaining > 0 ? 'text-amber-700' : 'text-[#526071]'
                        }`}
                      >
                        {formatCurrency(item.remaining)}
                      </div>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <div className="h-1.5 rounded-full bg-[#F3EFE6] overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${
                          item.overdue > 0 ? 'bg-red-600' : 'bg-[#1B4332]'
                        }`}
                        style={{ width: `${item.pct}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[10px] text-[#526071]">
                      <span>{item.pct}% paid</span>
                      <span className="font-semibold text-[#1B4332]">
                        {selected ? 'Showing invoices' : 'Click to filter'}
                      </span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Primary View Switcher (Staff only) */}
      {!isSingleStudentPortal && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex items-center gap-1 p-1 bg-[#F3EFE6] rounded-xl">
            {(
              [
                { id: 'invoices', label: `Invoices (${scopedInvoices.length})`, Icon: ReceiptText },
                { id: 'families', label: `By Family (${familyGroups.length})`, Icon: Users },
                { id: 'classes', label: `By Class (${bundle.classes.length})`, Icon: Building2 },
              ] as const
            ).map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setViewMode(id)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                  viewMode === id
                    ? 'bg-white text-[#1B4332] shadow-sm'
                    : 'text-[#526071] hover:text-[#1E293B]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{label}</span>
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <label className="text-xs font-medium text-[#526071] whitespace-nowrap">Month</label>
            <select
              value={filterMonth}
              onChange={(e) => setFilterMonth(e.target.value)}
              aria-label="Filter fee ledgers by billing month"
              className="rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-xs font-semibold text-[#1E293B] focus:outline-none focus:border-[#1B4332]"
            >
              <option value="all">All Months</option>
              {availableMonths.map((m) => (
                <option key={m} value={m}>
                  {formatMonthLabel(m)}
                </option>
              ))}
            </select>
          </div>
        </div>
      )}

      {/* VIEW 1: BY FAMILY (Inline Sibling Ledger View) */}
      {!isSingleStudentPortal && viewMode === 'families' && (
        <div key="fees-view-families" className="space-y-4 edunex-tab-enter">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative w-full sm:w-80">
              <Search className="w-4 h-4 text-[#526071] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={familySearch}
                onChange={(e) => setFamilySearch(e.target.value)}
                placeholder="Search parent name, phone, or student..."
                className="w-full rounded-xl border border-[#E5DFD3] bg-white pl-10 pr-9 py-2 text-sm focus:outline-none focus:border-[#1B4332]"
              />
              {familySearch && (
                <button
                  type="button"
                  onClick={() => setFamilySearch('')}
                  aria-label="Clear family search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#526071] hover:text-[#1E293B]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => setFamilyFilterPendingOnly((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold border transition-colors self-start sm:self-auto ${
                familyFilterPendingOnly
                  ? 'border-[#1B4332] bg-[#1B4332] text-[#FAF8F4]'
                  : 'border-[#E5DFD3] bg-white text-[#526071] hover:text-[#1E293B]'
              }`}
            >
              <span>Pending Balances Only</span>
            </button>
          </div>

          {filteredFamilyGroups.length === 0 ? (
            <div className="bg-white rounded-2xl border border-[#E5DFD3] p-10 text-center text-xs text-[#526071]">
              No matching family groups found. Add parent phone numbers on student profiles to group siblings automatically.
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
              {filteredFamilyGroups.map((fam) => {
                const famPct = fam.billed > 0 ? Math.min(100, Math.round((fam.paid / fam.billed) * 100)) : 0;
                return (
                  <div
                    key={fam.familyKey}
                    className="bg-white rounded-2xl border border-[#E5DFD3] p-4 space-y-3 card-interactive"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-[#1E293B]">
                            {fam.guardianName}
                          </span>
                          <span className="text-[11px] font-semibold text-[#1B4332]">
                            · {fam.students.length} {fam.students.length === 1 ? 'child' : 'children'}
                          </span>
                        </div>
                        <div className="font-mono text-xs text-[#526071] mt-0.5">
                          {fam.guardianPhone}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="text-[11px] text-[#526071]">Remaining</div>
                        <div
                          className={`font-mono text-base font-semibold tabular-nums ${
                            fam.remaining > 0 ? 'text-amber-700' : 'text-[#16A34A]'
                          }`}
                        >
                          {formatCurrency(fam.remaining)}
                        </div>
                      </div>
                    </div>

                    <div className="text-xs text-[#526071]">
                      {fam.students.map((s) => {
                        const cls = classById.get(s.classId);
                        return `${s.fullName}${cls ? ` (${cls.name})` : ''}`;
                      }).join(' · ')}
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[11px] font-mono text-[#526071] tabular-nums">
                        <span>Monthly: {formatCurrency(fam.totalMonthlyFee)}</span>
                        <span>
                          Paid {formatCurrency(fam.paid)} / {formatCurrency(fam.billed)} ({famPct}%)
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-[#F3EFE6] overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${
                            fam.overdueInvs > 0 ? 'bg-red-600' : 'bg-[#1B4332]'
                          }`}
                          style={{ width: `${famPct}%` }}
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E5DFD3]/70">
                      <div className="text-[11px] font-semibold">
                        {fam.overdueInvs > 0 ? (
                          <span className="text-red-700">{fam.overdueInvs} overdue</span>
                        ) : fam.remaining > 0 ? (
                          <span className="text-amber-700">Balance pending</span>
                        ) : (
                          <span className="text-[#16A34A]">All settled</span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {onIssueFamilyFees && fam.missingCount > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              onIssueFamilyFees({
                                familyKey: fam.familyKey,
                                guardianPhone: fam.guardianPhone,
                                month: currentMonthIso,
                                dueDate: getDefaultMonthlyDueDate(currentMonthIso),
                              })
                            }
                            className="rounded-lg border border-[#1B4332]/25 bg-white hover:bg-[#F3EFE6] px-2.5 py-1.5 text-xs font-semibold text-[#1B4332]"
                          >
                            Add Month ({fam.missingCount})
                          </button>
                        )}
                        {canManageFees && fam.remaining > 0 && fam.guardianPhone && (
                          <a
                            href={buildWhatsAppLink(
                              fam.guardianPhone,
                              `Hello ${fam.guardianName}, friendly family fee reminder from ${bundle.institute.name} for ${fam.students
                                .map((s) => s.fullName)
                                .join(', ')}: total pending balance is ${formatCurrency(fam.remaining)}. Thank you!`
                            )}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded-lg border border-[#E5DFD3] px-2.5 py-1.5 text-xs font-semibold text-[#1B4332] hover:bg-[#FAF8F4]"
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                            <span>Remind</span>
                          </a>
                        )}
                        {onRecordFamilyPayment && fam.remaining > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setPayingFamilyKey(fam.familyKey);
                              setFamPayDiscount('0');
                              setFamPayAmount(String(fam.remaining));
                              setFamPaidBy(fam.guardianName);
                              setFamPayMethod('Cash');
                              setFamPayDate(todayIso);
                              setFamPayNote('');
                            }}
                            className="rounded-lg bg-[#1B4332] hover:bg-[#2D6A4F] px-3 py-1.5 text-xs font-semibold text-[#FAF8F4]"
                          >
                            Pay Family
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* VIEW 2: BY CLASS / SECTION SUMMARY */}
      {!isSingleStudentPortal && viewMode === 'classes' && (
        <div
          key="fees-view-classes"
          className="bg-white rounded-2xl border border-[#E5DFD3] overflow-hidden edunex-tab-enter"
        >
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E5DFD3] bg-[#FAF8F4] text-[11px] font-semibold text-[#526071]">
                  <th className="py-3 px-4">Class &amp; Section</th>
                  <th className="py-3 px-4 text-right">Students</th>
                  <th className="py-3 px-4 text-right">Invoices</th>
                  <th className="py-3 px-4 text-right">Net Billed</th>
                  <th className="py-3 px-4 text-right">Collected</th>
                  <th className="py-3 px-4 text-right">Remaining</th>
                  <th className="py-3 px-4 w-44">Progress</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5DFD3] text-sm">
                {classFeeSummaries.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-10 px-4 text-center text-xs text-[#526071]">
                      No classes configured yet.
                    </td>
                  </tr>
                ) : (
                  classFeeSummaries.map((row) => (
                    <tr key={row.cls.id} className="hover:bg-[#FAF8F4]/70">
                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-[#1E293B]">{row.cls.name}</div>
                        <div className="text-[11px] text-[#526071]">
                          {row.overdue > 0 ? (
                            <span className="text-red-700 font-semibold">{row.overdue} overdue</span>
                          ) : row.remaining > 0 ? (
                            <span>Pending collection</span>
                          ) : row.invoiceCount > 0 ? (
                            <span className="text-[#16A34A] font-semibold">All settled</span>
                          ) : (
                            <span>No invoices</span>
                          )}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono text-xs tabular-nums">
                        {row.studentCount}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono text-xs tabular-nums">
                        {row.invoiceCount}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono text-xs tabular-nums">
                        {formatCurrency(row.billed)}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono text-xs font-semibold text-[#16A34A] tabular-nums">
                        {formatCurrency(row.paid)}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono text-xs font-semibold tabular-nums">
                        <span className={row.remaining > 0 ? 'text-amber-700' : 'text-[#526071]'}>
                          {formatCurrency(row.remaining)}
                        </span>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-2">
                          <div className="flex-1 h-2 rounded-full bg-[#F3EFE6] overflow-hidden">
                            <div
                              className="h-full bg-[#1B4332] rounded-full"
                              style={{ width: `${row.pct}%` }}
                            />
                          </div>
                          <span className="font-mono text-[11px] text-[#526071] w-9 text-right tabular-nums">
                            {row.pct}%
                          </span>
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => {
                            setFilterGradeLevel(row.cls.gradeLevel || 'all');
                            setFilterSectionId(row.cls.id);
                            setViewMode('invoices');
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#E5DFD3] bg-white hover:bg-[#FAF8F4] px-2.5 py-1.5 text-xs font-semibold text-[#1B4332]"
                        >
                          <span>View</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* VIEW 3: INVOICES LEDGER (Default + Student/Parent Portal) */}
      {(isSingleStudentPortal || viewMode === 'invoices') && (
        <div key="fees-view-invoices" className="space-y-3 edunex-tab-enter">
          {/* Filters & Sorting Strip */}
          <div className="flex flex-wrap items-center gap-2.5">
            {isSingleStudentPortal ? (
              <div className="flex flex-wrap items-center gap-2.5 w-full justify-between">
                <div className="flex flex-wrap items-center gap-2">
                  {isParent ? (
                    <>
                      <label className="text-xs font-medium text-[#526071] whitespace-nowrap">
                        Child
                      </label>
                      <select
                        value={activeParentChildFilter}
                        onChange={(e) => setParentChildFilter(e.target.value)}
                        aria-label="Filter fee invoices by child"
                        className="rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-xs font-semibold text-[#1E293B] focus:outline-none focus:border-[#1B4332]"
                      >
                        <option value="all">All Children ({bundle.students.length})</option>
                        {bundle.students.map((s) => {
                          const cls = classById.get(s.classId);
                          return (
                            <option key={s.id} value={s.id}>
                              {s.fullName}
                              {cls ? ` · ${cls.name}` : ''}
                            </option>
                          );
                        })}
                      </select>
                    </>
                  ) : (
                    <div className="inline-flex items-center gap-2 rounded-xl border border-[#1B4332]/20 bg-[#1B4332]/[0.06] px-3.5 py-2 text-xs font-semibold text-[#1B4332]">
                      <span>My Fee Ledger:</span>
                      <span className="text-[#1E293B]">
                        {focusedStudent ? `${focusedStudent.fullName} · ` : ''}
                        {focusedClass?.name || focusedStudent?.section || 'Class'}
                      </span>
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <label className="text-xs font-medium text-[#526071] whitespace-nowrap">
                    Month
                  </label>
                  <select
                    value={filterMonth}
                    onChange={(e) => setFilterMonth(e.target.value)}
                    aria-label="Filter fee invoices by month"
                    className="rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-xs font-semibold text-[#1E293B] focus:outline-none focus:border-[#1B4332]"
                  >
                    <option value="all">All Months</option>
                    {availableMonths.map((m) => (
                      <option key={m} value={m}>
                        {formatMonthLabel(m)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            ) : (
              <>
                <div className="flex items-center gap-2">
                  <label className="text-xs font-medium text-[#526071] whitespace-nowrap">Class</label>
                  <select
                    value={filterGradeLevel}
                    onChange={(e) => {
                      const nextGrade = e.target.value;
                      if (nextGrade === '__add_class__' && onQuickAdd) {
                        onQuickAdd('class', {
                          onCreated: (res) => {
                            setFilterGradeLevel(res.gradeLevel || res.label);
                            setFilterSectionId('all');
                          },
                        });
                        return;
                      }
                      setFilterGradeLevel(nextGrade);
                      setFilterSectionId('all');
                    }}
                    aria-label="Filter fee ledger by class"
                    className="rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-xs font-semibold text-[#1E293B] focus:outline-none focus:border-[#1B4332]"
                  >
                    <option value="all">All Classes</option>
                    {orderedClasses.map((grade) => (
                      <option key={grade} value={grade}>
                        {grade}
                      </option>
                    ))}
                    {isAdmin && onQuickAdd && (
                      <option value="__add_class__">+ Add Class...</option>
                    )}
                  </select>
                </div>
                <div className="flex items-center gap-2">
                  <label className="text-xs font-medium text-[#526071] whitespace-nowrap">Section</label>
                  <select
                    value={filterSectionId}
                    onChange={(e) => {
                      const nextSec = e.target.value;
                      if (nextSec === '__add_section__' && onQuickAdd) {
                        onQuickAdd('section', {
                          presetGradeLevel: filterGradeLevel !== 'all' ? filterGradeLevel : undefined,
                          onCreated: (res) => {
                            if (res.gradeLevel) setFilterGradeLevel(res.gradeLevel);
                            setFilterSectionId(res.id);
                          },
                        });
                        return;
                      }
                      setFilterSectionId(nextSec);
                    }}
                    aria-label="Filter fee ledger by section"
                    className="rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-xs font-semibold text-[#1E293B] focus:outline-none focus:border-[#1B4332]"
                  >
                    <option value="all">All Sections</option>
                    {sectionOptions.map((cls) => (
                      <option key={cls.id} value={cls.id}>
                        {filterGradeLevel === 'all'
                          ? `${cls.gradeLevel} — Sec ${cls.section}`
                          : `Sec ${cls.section}`}
                      </option>
                    ))}
                    {isAdmin && onQuickAdd && (
                      <option value="__add_section__">
                        {filterGradeLevel !== 'all'
                          ? `+ Add Section to ${filterGradeLevel}...`
                          : '+ Add Section...'}
                      </option>
                    )}
                  </select>
                </div>
                <div className="flex items-center gap-2">
                  <label className="text-xs font-medium text-[#526071] whitespace-nowrap">Sort</label>
                  <select
                    value={sortMode}
                    onChange={(e) => setSortMode(e.target.value as LedgerSortMode)}
                    aria-label="Sort fee invoices"
                    className="rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-xs font-semibold text-[#1E293B] focus:outline-none focus:border-[#1B4332]"
                  >
                    <option value="status-urgent">Overdue First</option>
                    <option value="balance-desc">Highest Balance</option>
                    <option value="due-asc">Oldest Due Date</option>
                    <option value="student-asc">Student Name</option>
                  </select>
                </div>
                {hasScopeFilter && (
                  <button
                    type="button"
                    onClick={resetAllFilters}
                    className="inline-flex items-center gap-1 rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-2.5 py-2 text-xs font-medium text-[#526071]"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Clear Filter</span>
                  </button>
                )}
              </>
            )}
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-[#F3EFE6] rounded-xl self-start">
              {(['all', 'overdue', 'partial', 'unpaid', 'paid'] as const).map((status) => (
                <button
                  key={status}
                  type="button"
                  onClick={() => setFilterStatus(status)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold capitalize transition-colors ${
                    filterStatus === status ? 'bg-white text-[#1B4332] shadow-sm' : 'text-[#526071]'
                  }`}
                >
                  {status} ({statusCounts[status]})
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-80">
              <Search className="w-4 h-4 text-[#526071] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  isParent
                    ? 'Search child, invoice, or month...'
                    : isStudent
                    ? 'Search invoice or month...'
                    : 'Search student, parent, phone, or ID...'
                }
                className="w-full rounded-xl border border-[#E5DFD3] bg-white pl-10 pr-9 py-2 text-sm focus:outline-none focus:border-[#1B4332]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear invoice search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#526071] hover:text-[#1E293B]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Active Filtered Totals Strip */}
          {filteredInvoices.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] font-mono text-[#526071] tabular-nums">
              <span>
                Showing <strong className="text-[#1E293B]">{filteredInvoices.length}</strong> of{' '}
                {bundle.fees.length} invoices
              </span>
              <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span>Billed: {formatCurrency(filteredTotals.netBilled)}</span>
                <span className="text-[#16A34A]">Paid: {formatCurrency(filteredTotals.paid)}</span>
                <span className={filteredTotals.remaining > 0 ? 'text-amber-700 font-semibold' : ''}>
                  Due: {formatCurrency(filteredTotals.remaining)}
                </span>
              </span>
            </div>
          )}

          {/* Mobile Stacked Cards (< md) */}
          <div className="md:hidden space-y-2.5">
            {filteredInvoices.length === 0 ? (
              <div className="bg-white rounded-2xl border border-[#E5DFD3] p-8 text-center space-y-2.5">
                <div className="text-xs font-semibold text-[#1E293B]">
                  {bundle.fees.length === 0
                    ? isParent
                      ? 'No fee invoices posted yet for your children'
                      : 'No fee invoices issued yet'
                    : 'No invoices match your filter'}
                </div>
                {(filterStatus !== 'all' || searchQuery || hasScopeFilter) && (
                  <button
                    type="button"
                    onClick={resetAllFilters}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3.5 py-1.5 text-xs font-semibold text-[#1E293B]"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Reset Filters</span>
                  </button>
                )}
              </div>
            ) : (
              filteredInvoices.map((inv) => {
                const stu = studentById.get(inv.studentId);
                const cls = stu ? classById.get(stu.classId) : undefined;
                const disc = getFeeDiscount(inv);
                const netDue = getFeeNetDue(inv);
                const balance = getFeeRemaining(inv);
                const waived = isFeeWaived(inv);
                const pct = netDue > 0 ? Math.min(100, Math.round((inv.amountPaid / netDue) * 100)) : 0;
                const dueHint = getDueDayHint(inv.dueDate, todayIso, balance);

                return (
                  <div
                    key={inv.id}
                    className="bg-white rounded-2xl border border-[#E5DFD3] p-4 space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        disabled={!stu}
                        onClick={() => stu && onOpenStudent?.(stu.id)}
                        className="text-left min-w-0"
                      >
                        <div className="font-semibold text-sm text-[#1E293B] truncate">
                          {stu?.fullName || 'Student'}
                        </div>
                        <div className="text-[11px] text-[#526071] truncate">
                          {cls?.name || stu?.section || '—'} · Roll {stu?.rollNo || '—'}
                          {stu?.guardianName ? ` · ${stu.guardianName}` : ''}
                        </div>
                      </button>
                      <span
                        className={`text-xs font-semibold shrink-0 ${
                          waived
                            ? 'text-[#526071]'
                            : inv.status === 'paid'
                            ? 'text-[#16A34A]'
                            : inv.status === 'overdue'
                            ? 'text-red-700'
                            : inv.status === 'partial'
                            ? 'text-amber-700'
                            : 'text-[#526071]'
                        }`}
                      >
                        {waived ? 'Waived' : inv.status.charAt(0).toUpperCase() + inv.status.slice(1)}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <div className="font-medium text-[#1E293B] truncate">{inv.title}</div>
                        <div className="font-mono text-[11px] text-[#526071]">
                          Due {inv.dueDate}
                          {dueHint && (
                            <span className={`ml-1.5 font-sans font-semibold ${dueHint.tone}`}>
                              · {dueHint.text}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="text-right font-mono tabular-nums shrink-0">
                        <div className={balance > 0 ? 'font-semibold text-amber-700' : waived ? 'text-[#526071]' : 'text-[#16A34A]'}>
                          {balance > 0 ? formatCurrency(balance) : waived ? 'Waived' : 'Settled'}
                        </div>
                        <div className="text-[10px] text-[#526071]">
                          {formatCurrency(inv.amountPaid)} / {formatCurrency(netDue)}
                          {disc > 0 ? ` (-${formatCurrency(disc)})` : ''}
                        </div>
                      </div>
                    </div>

                    {inv.status === 'partial' && (
                      <div className="h-1.5 rounded-full bg-[#F3EFE6] overflow-hidden">
                        <div className="h-full bg-amber-600 rounded-full" style={{ width: `${pct}%` }} />
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-[#E5DFD3]/70">
                      {inv.amountPaid > 0 && stu && (
                        <button
                          type="button"
                          onClick={() =>
                            exportFeeReceiptPdf({
                              institute: bundle.institute,
                              student: stu,
                              invoice: inv,
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-lg border border-[#E5DFD3] px-2.5 py-1.5 text-xs font-semibold text-[#1E293B]"
                        >
                          <FileDown className="w-3.5 h-3.5 text-[#1B4332]" />
                          <span>Receipt</span>
                        </button>
                      )}
                      {canManageFees && (
                        <button
                          type="button"
                          onClick={() => openEditInvoice(inv)}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#E5DFD3] px-2.5 py-1.5 text-xs font-semibold text-[#1E293B]"
                        >
                          <Edit3 className="w-3.5 h-3.5 text-[#1B4332]" />
                          <span>Edit</span>
                        </button>
                      )}
                      {canManageFees && balance > 0 && stu && (
                        <a
                          href={buildWhatsAppLink(
                            stu.guardianPhone,
                            `Hello ${stu.guardianName}, friendly fee reminder from ${bundle.institute.name} for ${stu.fullName}: ${inv.title} has an outstanding balance of ${formatCurrency(
                              balance
                            )} (due ${inv.dueDate}). Thank you!`
                          )}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 rounded-lg border border-[#E5DFD3] px-2.5 py-1.5 text-xs font-semibold text-[#1B4332]"
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                          <span>Remind</span>
                        </a>
                      )}
                      {canManageFees && balance > 0 && (
                        <button
                          type="button"
                          onClick={() => openPayModal(inv)}
                          className="inline-flex items-center gap-1 rounded-lg bg-[#1B4332] px-3 py-1.5 text-xs font-semibold text-[#FAF8F4]"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Pay</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Desktop Invoices Table (md+) */}
          <div className="hidden md:block bg-white rounded-2xl border border-[#E5DFD3] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E5DFD3] bg-[#FAF8F4] text-[11px] font-semibold text-[#526071]">
                    <th className="py-3 px-4">
                      {isParent ? 'Student & Class' : isStudent ? 'Student' : 'Student & Parent'}
                    </th>
                    <th className="py-3 px-4">Invoice</th>
                    <th className="py-3 px-4">Due Date</th>
                    <th className="py-3 px-4 text-right">
                      {isSingleStudentPortal ? 'Billed' : 'Total'}
                    </th>
                    <th className="py-3 px-4 text-right">Paid</th>
                    <th className="py-3 px-4 text-right">
                      {isSingleStudentPortal ? 'Pending' : 'Remaining'}
                    </th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody
                  key={`fees-${filterStatus}-${filterMonth}-${sortMode}`}
                  className="divide-y divide-[#E5DFD3] text-sm animate-fade-in"
                >
                  {filteredInvoices.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-10 px-4 text-center space-y-2.5">
                        <div className="text-xs font-semibold text-[#1E293B]">
                          {bundle.fees.length === 0
                            ? isParent
                              ? 'No fee invoices posted yet for your children'
                              : 'No fee invoices issued yet'
                            : 'No invoices match your filter'}
                        </div>
                        <div className="flex flex-wrap items-center justify-center gap-2">
                          {(filterStatus !== 'all' || searchQuery || hasScopeFilter) && (
                            <button
                              type="button"
                              onClick={resetAllFilters}
                              className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] hover:bg-[#F3EFE6] px-3.5 py-1.5 text-xs font-semibold text-[#1E293B]"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              <span>Reset Filters</span>
                            </button>
                          )}
                          {canManageFees && bundle.fees.length === 0 && bundle.students.length > 0 && (
                            <button
                              type="button"
                              onClick={openCreateInvoice}
                              className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-3.5 py-1.5 text-xs font-semibold text-[#FAF8F4]"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              <span>Issue First Invoice</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ) : (
                    filteredInvoices.map((inv) => {
                      const stu = studentById.get(inv.studentId);
                      const cls = stu ? classById.get(stu.classId) : undefined;
                      const disc = getFeeDiscount(inv);
                      const netDue = getFeeNetDue(inv);
                      const balance = getFeeRemaining(inv);
                      const waived = isFeeWaived(inv);
                      const pct = netDue > 0 ? Math.min(100, Math.round((inv.amountPaid / netDue) * 100)) : 0;
                      const dueHint = getDueDayHint(inv.dueDate, todayIso, balance);

                      return (
                        <tr key={inv.id} className="hover:bg-[#FAF8F4]/70">
                          <td className="py-3 px-4">
                            <button
                              type="button"
                              disabled={!stu}
                              onClick={() => stu && onOpenStudent?.(stu.id)}
                              className="text-left group disabled:cursor-default"
                            >
                              <div className="font-semibold text-[#1E293B] group-hover:text-[#1B4332] group-hover:underline">
                                {stu?.fullName || 'Student'}
                              </div>
                              <div className="text-[11px] text-[#526071] flex flex-wrap items-center gap-1.5">
                                <span className="font-mono">{stu?.admissionNo}</span>
                                {cls?.name && <span>· {cls.name}</span>}
                                {stu?.rollNo && <span className="font-mono">· R{stu.rollNo}</span>}
                              </div>
                              {!isSingleStudentPortal && stu?.guardianName && (
                                <div className="text-[11px] text-[#526071]">
                                  Parent: <span className="font-medium text-[#1E293B]">{stu.guardianName}</span>
                                  {stu.guardianPhone ? (
                                    <span className="font-mono ml-1">({stu.guardianPhone})</span>
                                  ) : null}
                                </div>
                              )}
                            </button>
                          </td>
                          <td className="py-3 px-4 min-w-[170px]">
                            <div className="font-medium text-[#1E293B]">{inv.title}</div>
                            <div className="text-xs text-[#526071]">
                              {inv.term}
                              {waived && (inv.waivedReason || inv.paymentNote) ? (
                                <span className="ml-1.5 text-[11px] text-[#526071]">
                                  · {inv.waivedReason || inv.paymentNote}
                                </span>
                              ) : null}
                            </div>
                            {inv.status === 'partial' && (
                              <div className="mt-1.5 flex items-center gap-2 max-w-[160px]">
                                <div className="flex-1 h-1.5 rounded-full bg-[#F3EFE6] overflow-hidden">
                                  <div
                                    className="h-full bg-amber-600 rounded-full"
                                    style={{ width: `${pct}%` }}
                                  />
                                </div>
                                <span className="font-mono text-[10px] text-amber-700 tabular-nums">
                                  {pct}%
                                </span>
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4 font-mono text-xs text-[#526071] tabular-nums whitespace-nowrap">
                            <div>{inv.dueDate}</div>
                            {dueHint && (
                              <div className={`text-[10px] font-sans font-semibold mt-0.5 ${dueHint.tone}`}>
                                {dueHint.text}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                            <div>{formatCurrency(inv.amountDue)}</div>
                            {disc > 0 && (
                              <div className="text-[11px] text-[#1B4332]">-{formatCurrency(disc)} disc</div>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                            <div className="font-semibold text-[#1B4332]">
                              {formatCurrency(inv.amountPaid)}
                            </div>
                            {(inv.paidBy || inv.paymentMethod) && inv.amountPaid > 0 && (
                              <div className="text-[11px] font-sans text-[#526071] max-w-[120px] truncate ml-auto">
                                {inv.paidBy ? inv.paidBy : inv.paymentMethod}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                            <span
                              className={
                                balance > 0 ? 'font-semibold text-amber-700' : 'text-[#526071]'
                              }
                            >
                              {formatCurrency(balance)}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-xs font-semibold whitespace-nowrap">
                            {waived ? (
                              <span className="text-[#526071]">Waived</span>
                            ) : (
                              <>
                                {inv.status === 'paid' && <span className="text-[#16A34A]">Paid</span>}
                                {inv.status === 'partial' && <span className="text-amber-700">Partial</span>}
                                {inv.status === 'unpaid' && <span className="text-[#526071]">Unpaid</span>}
                                {inv.status === 'overdue' && <span className="text-red-700">Overdue</span>}
                              </>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              {inv.amountPaid > 0 && stu && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    exportFeeReceiptPdf({
                                      institute: bundle.institute,
                                      student: stu,
                                      invoice: inv,
                                    })
                                  }
                                  className="inline-flex items-center gap-1 rounded-lg border border-[#E5DFD3] px-2.5 py-1.5 text-xs font-semibold text-[#1E293B] hover:bg-[#FAF8F4]"
                                >
                                  <FileDown className="w-3.5 h-3.5 text-[#1B4332]" />
                                  <span>Receipt</span>
                                </button>
                              )}
                              {canManageFees && (
                                <button
                                  type="button"
                                  onClick={() => openEditInvoice(inv)}
                                  title="Edit invoice"
                                  className="inline-flex items-center gap-1 rounded-lg border border-[#E5DFD3] px-2 py-1.5 text-xs font-semibold text-[#1E293B] hover:bg-[#FAF8F4]"
                                >
                                  <Edit3 className="w-3.5 h-3.5 text-[#1B4332]" />
                                </button>
                              )}
                              {canManageFees && balance > 0 && (
                                <button
                                  type="button"
                                  onClick={() => openPayModal(inv)}
                                  className="inline-flex items-center gap-1 rounded-lg bg-[#1B4332] px-2.5 py-1.5 text-xs font-semibold text-[#FAF8F4] hover:bg-[#2D6A4F]"
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  <span>Pay</span>
                                </button>
                              )}
                              {canManageFees && balance > 0 && stu && (
                                <a
                                  href={buildWhatsAppLink(
                                    stu.guardianPhone,
                                    `Hello ${stu.guardianName}, friendly fee reminder from ${bundle.institute.name} for ${stu.fullName}: ${inv.title} has an outstanding balance of ${formatCurrency(
                                      balance
                                    )} (due ${inv.dueDate}). Thank you!`
                                  )}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  title="Send WhatsApp reminder"
                                  className="inline-flex items-center gap-1 rounded-lg border border-[#E5DFD3] px-2 py-1.5 text-xs font-semibold text-[#1B4332] hover:bg-[#FAF8F4]"
                                >
                                  <MessageCircle className="w-3.5 h-3.5" />
                                </a>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Create / Edit Invoice Modal */}
      <FormModal
        isOpen={showAddInvoice && canManageFees}
        onClose={() => {
          setShowAddInvoice(false);
          setEditingFeeId(null);
        }}
        title={editingFeeId ? 'Edit Fee Invoice' : 'Create New Fee Invoice'}
        size="lg"
      >
        <form onSubmit={handleCreateInvoice} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">Student</label>
              <select
                required
                value={studentId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  if (nextId === '__add_student__' && onQuickAdd) {
                    onQuickAdd('student', {
                      presetGradeLevel: filterGradeLevel !== 'all' ? filterGradeLevel : undefined,
                      presetClassId: filterSectionId !== 'all' ? filterSectionId : undefined,
                      onCreated: (res) => setStudentId(res.id),
                    });
                    return;
                  }
                  setStudentId(nextId);
                  if (!editingFeeId) {
                    const picked = studentById.get(nextId);
                    if (picked?.monthlyFee && picked.monthlyFee > 0) {
                      setAmountDue(String(picked.monthlyFee));
                    }
                  }
                }}
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
              >
                {bundle.students.length === 0 && <option value="">Select Student...</option>}
                {groupStudentsBySection(bundle.students, bundle.classes).map((group) => (
                  <optgroup key={`fee-stu-${group.classId || group.label}`} label={group.label}>
                    {group.students.map((s) => (
                      <option key={s.id} value={s.id}>
                        Roll {s.rollNo} · {s.fullName} ({s.admissionNo})
                      </option>
                    ))}
                  </optgroup>
                ))}
                {isAdmin && onQuickAdd && (
                  <option value="__add_student__">+ Add Student...</option>
                )}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">Term</label>
              <input
                type="text"
                required
                value={term}
                onChange={(e) => setTerm(e.target.value)}
                placeholder="December 2026"
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-[#526071] mb-1">Description</label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">Total Amount (Rs)</label>
              <input
                type="number"
                min={0}
                required
                value={amountDue}
                onChange={(e) => setAmountDue(e.target.value)}
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">Discount (Rs)</label>
              <input
                type="number"
                min={0}
                value={invoiceDiscount}
                onChange={(e) => setInvoiceDiscount(e.target.value)}
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">Due Date</label>
              <input
                type="date"
                required
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm font-mono"
              />
            </div>
            <div className="flex flex-col justify-end rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-xs">
              <span className="text-[#526071]">Net Payable</span>
              <span className="font-mono font-semibold text-[#1B4332] tabular-nums">
                {formatCurrency(
                  Math.max(
                    0,
                    (Number(amountDue) || 0) -
                      Math.min(Number(amountDue) || 0, Number(invoiceDiscount) || 0)
                  )
                )}
              </span>
            </div>
          </div>

          {editingFeeId && editingInvoice && isAdmin && (onRevokeFee || onDeleteFee) && (
            <div className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="text-xs text-[#526071]">
                <span className="font-semibold text-[#1E293B]">Late student or billing error?</span>{' '}
                Waive this month (Rs 0, skips auto-run) or remove the invoice.
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {onRevokeFee && !isFeeWaived(editingInvoice) && (
                  <button
                    type="button"
                    onClick={() => {
                      const stuLabel = editingStudent?.fullName
                        ? `${editingStudent.fullName} — ${editingInvoice.title}`
                        : editingInvoice.title;
                      setShowAddInvoice(false);
                      setEditingFeeId(null);
                      onRevokeFee({
                        id: editingInvoice.id,
                        mode: 'waive',
                        reason: 'Waived for this month',
                        label: stuLabel,
                      });
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-white hover:bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800"
                  >
                    <ShieldOff className="w-3.5 h-3.5" />
                    <span>Waive Fee (Rs 0)</span>
                  </button>
                )}
                {onRevokeFee && editingAmountPaid > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      const stuLabel = editingStudent?.fullName
                        ? `${editingStudent.fullName} — ${editingInvoice.title}`
                        : editingInvoice.title;
                      setShowAddInvoice(false);
                      setEditingFeeId(null);
                      onRevokeFee({
                        id: editingInvoice.id,
                        mode: 'revoke_payment',
                        label: stuLabel,
                      });
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-3 py-1.5 text-xs font-semibold text-[#1E293B]"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Revoke Payment</span>
                  </button>
                )}
                {onDeleteFee && (
                  <button
                    type="button"
                    onClick={() => {
                      const stuLabel = editingStudent?.fullName
                        ? `${editingStudent.fullName} — ${editingInvoice.title}`
                        : editingInvoice.title;
                      setShowAddInvoice(false);
                      setEditingFeeId(null);
                      onDeleteFee({
                        id: editingInvoice.id,
                        label: stuLabel,
                      });
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-white hover:bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Remove Fee</span>
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => {
                setShowAddInvoice(false);
                setEditingFeeId(null);
              }}
              className="px-4 py-2 rounded-xl border border-[#E5DFD3] bg-white text-xs font-semibold text-[#526071] min-h-[40px]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-5 py-2 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] text-xs font-semibold text-[#FAF8F4] min-h-[40px]"
            >
              {editingFeeId ? 'Update Invoice' : 'Issue Invoice'}
            </button>
          </div>
        </form>
      </FormModal>

      {/* Record Payment Modal */}
      <FormModal
        isOpen={Boolean(payingInvoiceId) && canManageFees}
        onClose={() => {
          setPayingInvoiceId(null);
          setPayAmount('');
          setPayNote('');
        }}
        title="Record Fee Payment"
        subtitle={
          payingInvoice
            ? `${payingStudent?.fullName || 'Student'} · ${payingInvoice.title}`
            : undefined
        }
        size="md"
      >
        <form onSubmit={handleConfirmPayment} className="space-y-3">
          {payingInvoice && (
            <div className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] p-2.5 sm:p-3 grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
              <div>
                <div className="text-[#526071]">Total Amount</div>
                <div className="mt-0.5 font-mono font-semibold text-[#1E293B] tabular-nums">
                  {formatCurrency(draftTotalAmount)}
                </div>
              </div>
              <div>
                <div className="text-[#526071]">Discount</div>
                <div className="mt-0.5 font-mono font-semibold text-[#1B4332] tabular-nums">
                  {formatCurrency(draftDiscount)}
                </div>
              </div>
              <div>
                <div className="text-[#526071]">Paid Total</div>
                <div className="mt-0.5 font-mono font-semibold text-[#16A34A] tabular-nums">
                  {formatCurrency(draftPrevPaid + Math.min(draftDueNow, draftPayingNow))}
                </div>
              </div>
              <div>
                <div className="text-[#526071]">Remaining</div>
                <div className="mt-0.5 font-mono font-semibold text-amber-700 tabular-nums">
                  {formatCurrency(draftRemainingAfter)}
                </div>
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">
                Total Amount (Rs)
              </label>
              <input
                type="number"
                min={0}
                required
                value={payTotalAmount}
                onChange={(e) => setPayTotalAmount(e.target.value)}
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-1.5 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">
                Discount (Rs)
              </label>
              <input
                type="number"
                min={0}
                value={payDiscount}
                onChange={(e) => setPayDiscount(e.target.value)}
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-1.5 text-sm font-mono"
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between gap-2 mb-1">
              <label className="block text-xs font-medium text-[#526071]">
                Paid Amount Now (Rs)
              </label>
              {draftDueNow > 0 && (
                <div className="flex items-center gap-2 text-[11px] font-semibold">
                  <button
                    type="button"
                    onClick={() => setPayAmount(String(draftDueNow))}
                    className="text-[#1B4332] hover:underline"
                  >
                    Full ({formatCurrency(draftDueNow)})
                  </button>
                  {draftDueNow >= 2 && (
                    <button
                      type="button"
                      onClick={() => setPayAmount(String(Math.round(draftDueNow / 2)))}
                      className="text-[#526071] hover:text-[#1E293B] hover:underline"
                    >
                      50%
                    </button>
                  )}
                  {draftDueNow >= 4 && (
                    <button
                      type="button"
                      onClick={() => setPayAmount(String(Math.round(draftDueNow / 4)))}
                      className="text-[#526071] hover:text-[#1E293B] hover:underline"
                    >
                      25%
                    </button>
                  )}
                </div>
              )}
            </div>
            <input
              type="number"
              min={0}
              max={Math.max(draftDueNow, 0)}
              value={payAmount}
              onChange={(e) => setPayAmount(e.target.value)}
              className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-1.5 text-sm font-mono"
            />
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div className="col-span-2 sm:col-span-1">
              <label className="block text-xs font-medium text-[#526071] mb-1">Paid By</label>
              <input
                type="text"
                value={payPaidBy}
                onChange={(e) => setPayPaidBy(e.target.value)}
                placeholder="Parent / Guardian / Student"
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">Payment Method</label>
              <select
                value={payMethod}
                onChange={(e) => setPayMethod(e.target.value)}
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-1.5 text-sm"
              >
                <option value="Cash">Cash</option>
                <option value="Bank Transfer">Bank Transfer</option>
                <option value="JazzCash">JazzCash</option>
                <option value="EasyPaisa">EasyPaisa</option>
                <option value="Card">Card</option>
                <option value="Check">Check</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">Payment Date</label>
              <input
                type="date"
                value={payDate}
                onChange={(e) => setPayDate(e.target.value)}
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-1.5 text-sm font-mono"
              />
            </div>
            <div className="col-span-2 sm:col-span-1">
              <label className="block text-xs font-medium text-[#526071] mb-1">Note (Optional)</label>
              <input
                type="text"
                value={payNote}
                onChange={(e) => setPayNote(e.target.value)}
                placeholder="Receipt / reference note"
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-1.5 text-sm"
              />
            </div>
          </div>

          {payingInvoice && isAdmin && (onRevokeFee || onDeleteFee) && (
            <div className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] p-2.5 flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-[#526071]">
                No fee this month?
              </span>
              <div className="flex flex-wrap items-center gap-2">
                {onRevokeFee && !isFeeWaived(payingInvoice) && (
                  <button
                    type="button"
                    onClick={() => {
                      const stuLabel = payingStudent?.fullName
                        ? `${payingStudent.fullName} — ${payingInvoice.title}`
                        : payingInvoice.title;
                      const note = payNote.trim() || 'Waived for this month';
                      setPayingInvoiceId(null);
                      setPayAmount('');
                      setPayNote('');
                      onRevokeFee({
                        id: payingInvoice.id,
                        mode: 'waive',
                        reason: note,
                        label: stuLabel,
                      });
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-white hover:bg-amber-50 px-2.5 py-1.5 text-[11px] font-semibold text-amber-800"
                  >
                    <ShieldOff className="w-3.5 h-3.5" />
                    <span>Waive Fee (Rs 0)</span>
                  </button>
                )}
                {onDeleteFee && (
                  <button
                    type="button"
                    onClick={() => {
                      const stuLabel = payingStudent?.fullName
                        ? `${payingStudent.fullName} — ${payingInvoice.title}`
                        : payingInvoice.title;
                      setPayingInvoiceId(null);
                      setPayAmount('');
                      setPayNote('');
                      onDeleteFee({
                        id: payingInvoice.id,
                        label: stuLabel,
                      });
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white hover:bg-red-50 px-2.5 py-1.5 text-[11px] font-semibold text-red-700"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Remove Fee</span>
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => {
                setPayingInvoiceId(null);
                setPayAmount('');
                setPayNote('');
              }}
              className="px-4 py-2 rounded-xl border border-[#E5DFD3] bg-white text-xs font-semibold text-[#526071] min-h-[40px]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-5 py-2 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] text-xs font-semibold text-[#FAF8F4] min-h-[40px]"
            >
              Confirm Payment
            </button>
          </div>
        </form>
      </FormModal>

      {/* Auto-Generate Monthly Fees Modal */}
      <FormModal
        isOpen={showMonthlyModal && canManageFees && Boolean(onGenerateMonthlyFees)}
        onClose={() => setShowMonthlyModal(false)}
        title="Generate Monthly Fee Ledgers"
        subtitle="Automatically creates missing monthly invoices for active students with a monthly fee set."
        size="md"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onGenerateMonthlyFees?.({ month: genMonth, dueDate: genDueDate });
            setShowMonthlyModal(false);
          }}
          className="space-y-4"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">Billing Month</label>
              <input
                type="month"
                required
                value={genMonth}
                onChange={(e) => {
                  const nextM = e.target.value;
                  setGenMonth(nextM);
                  setGenDueDate(getDefaultMonthlyDueDate(nextM));
                }}
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">Due Date</label>
              <input
                type="date"
                required
                value={genDueDate}
                onChange={(e) => setGenDueDate(e.target.value)}
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm font-mono"
              />
            </div>
          </div>

          <div className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] p-4 text-xs space-y-1">
            <div className="font-semibold text-[#1E293B]">
              {modalMonthPlan.length > 0
                ? `${modalMonthPlan.length} new invoice${modalMonthPlan.length === 1 ? '' : 's'} will be added for ${formatMonthLabel(genMonth)}`
                : `All eligible active students already have a ledger entry for ${formatMonthLabel(genMonth)}.`}
            </div>
            {modalMonthPlan.length > 0 && (
              <div className="text-[#526071] font-mono tabular-nums">
                Combined amount: {formatCurrency(modalMonthTotal)}
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setShowMonthlyModal(false)}
              className="px-4 py-2 rounded-xl border border-[#E5DFD3] bg-white text-xs font-semibold text-[#526071] min-h-[40px]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={modalMonthPlan.length === 0}
              className="px-5 py-2 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] text-xs font-semibold text-[#FAF8F4] min-h-[40px] disabled:opacity-50"
            >
              Generate {modalMonthPlan.length > 0 ? `(${modalMonthPlan.length})` : ''}
            </button>
          </div>
        </form>
      </FormModal>

      {/* Family Payment Modal */}
      <FormModal
        isOpen={Boolean(activePayingFamily) && canManageFees && Boolean(onRecordFamilyPayment)}
        onClose={() => setPayingFamilyKey(null)}
        title={activePayingFamily ? `Pay Family Fee — ${activePayingFamily.guardianName}` : 'Pay Family Fee'}
        subtitle={
          activePayingFamily
            ? `${activePayingFamily.guardianPhone} · ${activePayingFamily.students.length} linked ${activePayingFamily.students.length === 1 ? 'student' : 'students'}`
            : undefined
        }
        size="lg"
      >
        {activePayingFamily && (
          <form onSubmit={handleConfirmFamilyPayment} className="space-y-4">
            <div className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] p-3.5 text-xs space-y-2">
              <div className="font-semibold text-[#1E293B]">
                Siblings included: {activePayingFamily.students.map((s) => s.fullName).join(', ')}
              </div>
              <div className="grid grid-cols-3 gap-2 pt-1 border-t border-[#E5DFD3]">
                <div>
                  <div className="text-[#526071]">Total Pending</div>
                  <div className="font-mono font-semibold text-[#1E293B] tabular-nums">
                    {formatCurrency(activePayingFamily.remaining)}
                  </div>
                </div>
                <div>
                  <div className="text-[#526071]">Discount</div>
                  <div className="font-mono font-semibold text-[#1B4332] tabular-nums">
                    {formatCurrency(
                      Math.min(activePayingFamily.remaining, Math.max(0, Math.round(Number(famPayDiscount) || 0)))
                    )}
                  </div>
                </div>
                <div>
                  <div className="text-[#526071]">Remaining After</div>
                  <div className="font-mono font-semibold text-amber-700 tabular-nums">
                    {formatCurrency(
                      Math.max(
                        0,
                        activePayingFamily.remaining -
                          Math.max(0, Math.round(Number(famPayDiscount) || 0)) -
                          Math.max(0, Math.round(Number(famPayAmount) || 0))
                      )
                    )}
                  </div>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#526071] mb-1">
                  Family Discount (Rs)
                </label>
                <input
                  type="number"
                  min={0}
                  value={famPayDiscount}
                  onChange={(e) => setFamPayDiscount(e.target.value)}
                  className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="block text-xs font-medium text-[#526071]">
                    Paid Amount (Rs)
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setFamPayAmount(
                        String(
                          Math.max(
                            0,
                            activePayingFamily.remaining - Math.max(0, Math.round(Number(famPayDiscount) || 0))
                          )
                        )
                      )
                    }
                    className="text-[11px] font-semibold text-[#1B4332] hover:underline"
                  >
                    Full
                  </button>
                </div>
                <input
                  type="number"
                  min={0}
                  value={famPayAmount}
                  onChange={(e) => setFamPayAmount(e.target.value)}
                  className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#526071] mb-1">Paid By</label>
                <input
                  type="text"
                  value={famPaidBy}
                  onChange={(e) => setFamPaidBy(e.target.value)}
                  placeholder="Parent / Guardian name"
                  className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#526071] mb-1">Payment Method</label>
                <select
                  value={famPayMethod}
                  onChange={(e) => setFamPayMethod(e.target.value)}
                  className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
                >
                  <option value="Cash">Cash</option>
                  <option value="Bank Transfer">Bank Transfer</option>
                  <option value="JazzCash">JazzCash</option>
                  <option value="EasyPaisa">EasyPaisa</option>
                  <option value="Card">Card</option>
                  <option value="Check">Check</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#526071] mb-1">Payment Date</label>
                <input
                  type="date"
                  value={famPayDate}
                  onChange={(e) => setFamPayDate(e.target.value)}
                  className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#526071] mb-1">Note (Optional)</label>
                <input
                  type="text"
                  value={famPayNote}
                  onChange={(e) => setFamPayNote(e.target.value)}
                  placeholder="Combined family receipt note"
                  className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPayingFamilyKey(null)}
                className="px-4 py-2 rounded-xl border border-[#E5DFD3] bg-white text-xs font-semibold text-[#526071] min-h-[40px]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-5 py-2 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] text-xs font-semibold text-[#FAF8F4] min-h-[40px]"
              >
                Record Family Payment
              </button>
            </div>
          </form>
        )}
      </FormModal>

      <ReminderQueueModal
        open={showReminders}
        instituteId={bundle.institute.id}
        instituteName={bundle.institute.name}
        category="fees"
        title="Fee Reminder Queue"
        subtitle="Overdue balances appear first. Launching WhatsApp marks the reminder sent for today."
        dateIso={new Date().toISOString().slice(0, 10)}
        items={feeReminderItems}
        onClose={() => setShowReminders(false)}
      />
    </div>
  );
};
