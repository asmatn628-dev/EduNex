import React, { useMemo, useState } from 'react';
import {
  CalendarPlus,
  CheckCircle2,
  Download,
  Edit3,
  FileDown,
  MessageCircle,
  Plus,
  RotateCcw,
  Search,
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

interface FeesModuleProps {
  bundle: InstituteBundle;
  effectiveRole: UserRole;
  onSaveFee: (fee: Partial<FeeInvoice>) => void;
  onRecordPayment: (payload: RecordFeePaymentPayload) => void;
  onGenerateMonthlyFees?: (payload: { month: string; dueDate: string }) => void;
  onIssueFamilyFees?: (payload: { familyKey: string; guardianPhone: string; month: string; dueDate: string }) => void;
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

export const FeesModule: React.FC<FeesModuleProps> = ({
  bundle,
  effectiveRole,
  onSaveFee,
  onRecordPayment,
  onGenerateMonthlyFees,
  onIssueFamilyFees,
  onRecordFamilyPayment,
  onOpenStudent,
  onQuickAdd,
}) => {
  const isAdmin = effectiveRole === 'admin';
  const isTeacher = effectiveRole === 'teacher';
  const isStudent = effectiveRole === 'student';
  const canManageFees = isAdmin || isTeacher;
  const currentMonthIso = useMemo(() => new Date().toISOString().slice(0, 7), []);
  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);

  const [filterStatus, setFilterStatus] = useState<'all' | FeeInvoice['status']>('all');
  const [filterGradeLevel, setFilterGradeLevel] = useState<string>('all');
  const [filterSectionId, setFilterSectionId] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [showAddInvoice, setShowAddInvoice] = useState(false);
  const [editingFeeId, setEditingFeeId] = useState<string | null>(null);
  const [editingAmountPaid, setEditingAmountPaid] = useState<number>(0);

  const getDefaultDueDate = () =>
    new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);

  const [studentId, setStudentId] = useState(bundle.students[0]?.id || '');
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

  // Family fee modal state
  const [showFamilyModal, setShowFamilyModal] = useState(false);
  const [familySearch, setFamilySearch] = useState('');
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

  const scopedInvoices = useMemo(() => {
    if (filterGradeLevel === 'all' && filterSectionId === 'all') {
      return bundle.fees;
    }
    const gradeNeedle = filterGradeLevel.trim().toLowerCase();
    return bundle.fees.filter((f) => {
      const stu = studentById.get(f.studentId);
      if (!stu) return false;
      if (filterSectionId !== 'all') {
        return stu.classId === filterSectionId;
      }
      const cls = classById.get(stu.classId);
      return (cls?.gradeLevel || '').trim().toLowerCase() === gradeNeedle;
    });
  }, [bundle.fees, filterGradeLevel, filterSectionId, studentById, classById]);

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
    return scopedInvoices.filter((f) => {
      if (filterStatus !== 'all' && f.status !== filterStatus) return false;
      if (q) {
        const stu = studentById.get(f.studentId);
        const cls = stu ? classById.get(stu.classId) : undefined;
        const match =
          f.title.toLowerCase().includes(q) ||
          f.term.toLowerCase().includes(q) ||
          (stu?.fullName || '').toLowerCase().includes(q) ||
          (stu?.admissionNo || '').toLowerCase().includes(q) ||
          (cls?.name || '').toLowerCase().includes(q) ||
          (cls?.gradeLevel || '').toLowerCase().includes(q) ||
          (cls?.section || '').toLowerCase().includes(q);
        if (!match) return false;
      }
      return true;
    });
  }, [scopedInvoices, studentById, classById, filterStatus, searchQuery]);

  const totalBilledRaw = scopedInvoices.reduce((a, f) => a + Math.max(0, Number(f.amountDue) || 0), 0);
  const totalDiscounts = scopedInvoices.reduce((a, f) => a + getFeeDiscount(f), 0);
  const totalDue = Math.max(0, totalBilledRaw - totalDiscounts);
  const totalPaid = scopedInvoices.reduce((a, f) => a + Math.max(0, Number(f.amountPaid) || 0), 0);
  const totalOutstanding = scopedInvoices.reduce((a, f) => a + getFeeRemaining(f), 0);
  const collectionPct = totalDue > 0 ? Math.min(100, Math.round((totalPaid / totalDue) * 100)) : 0;
  const overdueCount = statusCounts.overdue;
  const hasScopeFilter = filterGradeLevel !== 'all' || filterSectionId !== 'all';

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
    return groups.map((g) => {
      const stuIds = new Set(g.students.map((s) => s.id));
      const invs = bundle.fees.filter((f) => stuIds.has(f.studentId));
      const remaining = invs.reduce((sum, f) => sum + getFeeRemaining(f), 0);
      const billed = invs.reduce((sum, f) => sum + getFeeNetDue(f), 0);
      const paid = invs.reduce((sum, f) => sum + Math.max(0, Number(f.amountPaid) || 0), 0);
      const missingCount = planMonthlyFeeInvoices({
        instituteId: bundle.institute.id,
        students: g.students,
        existingFees: bundle.fees,
        month: currentMonthIso,
      }).length;
      return { ...g, invoices: invs, remaining, billed, paid, missingCount };
    });
  }, [bundle.students, bundle.classes, bundle.fees, bundle.institute.id, currentMonthIso]);

  const filteredFamilyGroups = useMemo(() => {
    const q = familySearch.trim().toLowerCase();
    if (!q) return familyGroups;
    return familyGroups.filter(
      (g) =>
        g.guardianName.toLowerCase().includes(q) ||
        g.guardianPhone.toLowerCase().includes(q) ||
        g.students.some((s) => s.fullName.toLowerCase().includes(q))
    );
  }, [familyGroups, familySearch]);

  const activePayingFamily = payingFamilyKey
    ? familyGroups.find((g) => g.familyKey === payingFamilyKey) || null
    : null;

  const activeScopeLabel = useMemo(() => {
    if (filterSectionId !== 'all') {
      const cls = classById.get(filterSectionId);
      return cls ? `${cls.gradeLevel} — Sec ${cls.section}` : 'Selected Section';
    }
    if (filterGradeLevel !== 'all') {
      return filterGradeLevel;
    }
    return 'All Classes & Sections';
  }, [filterGradeLevel, filterSectionId, classById]);

  const payingInvoice = payingInvoiceId
    ? bundle.fees.find((f) => f.id === payingInvoiceId) || null
    : null;
  const payingStudent = payingInvoice ? studentById.get(payingInvoice.studentId) || null : null;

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
    setTitle(`Monthly Fee — ${formatMonthLabel(currentMonthIso)}`);
    setTerm(formatMonthLabel(currentMonthIso));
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
    const due = Math.max(1, Math.round(Number(amountDue) || 0));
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
    exportFeeLedgerPdf({
      institute: bundle.institute,
      filterLabel: `${activeScopeLabel} · ${filterStatus === 'all' ? 'All Statuses' : `Status: ${filterStatus.toUpperCase()}`}`,
      totals: { billed, collected, outstanding: Math.max(0, billed - collected) },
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

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[#E5DFD3] pb-5">
        <div>
          <p className="text-xs text-[#526071]">
            {isTeacher
              ? `Assigned Class Fee Ledger · ${bundle.classes.map((c) => c.name).join(', ') || 'No assigned class yet'}`
              : 'Tuition, Receipts & Reminders'}
          </p>
          <h1 className="mt-1 font-display text-2xl font-semibold text-[#1E293B]">
            {isTeacher ? 'My Class Fee Ledger' : 'Fee Ledger'}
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
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#1B4332]/25 bg-white hover:bg-[#F3EFE6] px-3.5 py-2.5 text-xs font-semibold text-[#1B4332] whitespace-nowrap min-h-[42px]"
            >
              <CalendarPlus className="w-3.5 h-3.5" />
              <span>
                Monthly Fees{missingCurrentMonthPlan.length > 0 ? ` (${missingCurrentMonthPlan.length})` : ''}
              </span>
            </button>
          )}
          {canManageFees && familyGroups.length > 0 && (
            <button
              type="button"
              onClick={() => setShowFamilyModal(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#1B4332]/25 bg-white hover:bg-[#F3EFE6] px-3.5 py-2.5 text-xs font-semibold text-[#1B4332] whitespace-nowrap min-h-[42px]"
            >
              <Users className="w-3.5 h-3.5" />
              <span>Family Fees</span>
            </button>
          )}
          {canManageFees && feeReminderItems.length > 0 && (
            <button
              type="button"
              onClick={() => setShowReminders(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#1B4332]/25 bg-white hover:bg-[#F3EFE6] px-3.5 py-2.5 text-xs font-semibold text-[#1B4332] whitespace-nowrap min-h-[42px]"
            >
              <MessageCircle className="w-3.5 h-3.5" />
              <span>Reminders ({feeReminderItems.length})</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-3.5 py-2.5 text-xs font-semibold text-[#1E293B] whitespace-nowrap min-h-[42px]"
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
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-4 py-2.5 text-xs font-semibold text-[#FAF8F4] whitespace-nowrap min-h-[42px]"
            >
              <Plus className="w-4 h-4" />
              <span>Issue Fee Invoice</span>
            </button>
          )}
        </div>
      </div>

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
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border border-[#E5DFD3] p-5 card-interactive">
          <div className="text-xs text-[#526071]">Net Billed</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-[#1E293B] tabular-nums">
            {formatCurrency(totalDue)}
          </div>
          {totalDiscounts > 0 && (
            <div className="mt-1 text-[11px] text-[#526071] font-mono tabular-nums">
              Discounts: {formatCurrency(totalDiscounts)}
            </div>
          )}
        </div>
        <div className="bg-white rounded-2xl border border-[#E5DFD3] p-5 card-interactive">
          <div className="text-xs text-[#526071]">Collected</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-[#16A34A] tabular-nums">
            {formatCurrency(totalPaid)}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-[#E5DFD3] p-5 card-interactive">
          <div className="text-xs text-[#526071]">Remaining Balance</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-amber-700 tabular-nums">
            {formatCurrency(totalOutstanding)}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-[#E5DFD3] p-5 card-interactive">
          <div className="text-xs text-[#526071]">Overdue Accounts</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-red-700 tabular-nums">
            {overdueCount}
          </div>
        </div>
      </div>

      {totalDue > 0 && (
        <div className="bg-white rounded-2xl border border-[#E5DFD3] p-4 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-[#1E293B]">Fee Collection Progress</span>
            <span className="font-mono text-[#526071] tabular-nums">
              {collectionPct}% collected ({formatCurrency(totalPaid)} of {formatCurrency(totalDue)})
            </span>
          </div>
          <div className="h-2 rounded-full bg-[#F3EFE6] overflow-hidden">
            <div
              className="h-full bg-[#1B4332] rounded-full transition-all duration-300"
              style={{ width: `${collectionPct}%` }}
            />
          </div>
        </div>
      )}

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
                placeholder="Term 3"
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
                min={1}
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
                {formatCurrency(Math.max(0, (Number(amountDue) || 0) - Math.min(Number(amountDue) || 0, Number(invoiceDiscount) || 0)))}
              </span>
            </div>
          </div>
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

      {/* Record Payment Pop-Up Modal (Total Amount, Discount, Paid Amount, Remaining, Paid By) */}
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
              <label className="block text-xs font-medium text-[#526071] mb-1">
                Paid By
              </label>
              <input
                type="text"
                value={payPaidBy}
                onChange={(e) => setPayPaidBy(e.target.value)}
                placeholder="Parent / Guardian / Student"
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">
                Payment Method
              </label>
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
              <label className="block text-xs font-medium text-[#526071] mb-1">
                Payment Date
              </label>
              <input
                type="date"
                value={payDate}
                onChange={(e) => setPayDate(e.target.value)}
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-1.5 text-sm font-mono"
              />
            </div>
            <div className="col-span-2 sm:col-span-1">
              <label className="block text-xs font-medium text-[#526071] mb-1">
                Note (Optional)
              </label>
              <input
                type="text"
                value={payNote}
                onChange={(e) => setPayNote(e.target.value)}
                placeholder="Receipt / reference note"
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-1.5 text-sm"
              />
            </div>
          </div>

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

      {/* Family Fee Billing & Payment Modal */}
      <FormModal
        isOpen={showFamilyModal && canManageFees}
        onClose={() => {
          setShowFamilyModal(false);
          setPayingFamilyKey(null);
        }}
        title={activePayingFamily ? `Pay Family Fee — ${activePayingFamily.guardianName}` : 'Fees by Family (Grouped by Parent Phone)'}
        subtitle={
          activePayingFamily
            ? `${activePayingFamily.guardianPhone} · ${activePayingFamily.students.length} linked ${activePayingFamily.students.length === 1 ? 'student' : 'students'}`
            : 'Issue monthly invoices or record a combined payment automatically across siblings sharing the same parent phone number.'
        }
        size="lg"
      >
        {activePayingFamily ? (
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
                    {formatCurrency(Math.min(activePayingFamily.remaining, Math.max(0, Math.round(Number(famPayDiscount) || 0))))}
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
                        String(Math.max(0, activePayingFamily.remaining - Math.max(0, Math.round(Number(famPayDiscount) || 0))))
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

            <div className="flex justify-between gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPayingFamilyKey(null)}
                className="px-4 py-2 rounded-xl border border-[#E5DFD3] bg-white text-xs font-semibold text-[#526071] min-h-[40px]"
              >
                Back to Families
              </button>
              <button
                type="submit"
                className="px-5 py-2 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] text-xs font-semibold text-[#FAF8F4] min-h-[40px]"
              >
                Record Family Payment
              </button>
            </div>
          </form>
        ) : (
          <div className="space-y-4">
            <div className="relative">
              <Search className="w-4 h-4 text-[#526071] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={familySearch}
                onChange={(e) => setFamilySearch(e.target.value)}
                placeholder="Search parent name, phone, or student..."
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] pl-10 pr-4 py-2 text-sm"
              />
            </div>

            <div className="max-h-[55vh] overflow-y-auto space-y-2.5 pr-1">
              {filteredFamilyGroups.length === 0 ? (
                <div className="py-8 text-center text-xs text-[#526071]">
                  No family phone groups found. Add parent phone numbers on student profiles to group siblings automatically.
                </div>
              ) : (
                filteredFamilyGroups.map((fam) => (
                  <div
                    key={fam.familyKey}
                    className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-[#1E293B]">
                          {fam.guardianName}
                        </span>
                        <span className="font-mono text-xs text-[#526071]">
                          {fam.guardianPhone}
                        </span>
                        <span className="text-[11px] font-semibold text-[#1B4332]">
                          {fam.students.length} {fam.students.length === 1 ? 'student' : 'students'}
                        </span>
                      </div>
                      <div className="text-xs text-[#526071]">
                        {fam.students.map((s) => s.fullName).join(', ')}
                      </div>
                      <div className="text-[11px] font-mono text-[#526071] tabular-nums">
                        Monthly: {formatCurrency(fam.totalMonthlyFee)} · Paid: {formatCurrency(fam.paid)} · Remaining:{' '}
                        <strong className={fam.remaining > 0 ? 'text-amber-700' : 'text-[#16A34A]'}>
                          {formatCurrency(fam.remaining)}
                        </strong>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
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
                          className="rounded-lg border border-[#1B4332]/25 bg-white hover:bg-[#F3EFE6] px-3 py-1.5 text-xs font-semibold text-[#1B4332]"
                        >
                          Add Month ({fam.missingCount})
                        </button>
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
                ))
              )}
            </div>
          </div>
        )}
      </FormModal>

      {/* Class, Section, Status & Search Filter Strip */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2.5">
          {isStudent ? (
            <div className="inline-flex items-center gap-2 rounded-xl border border-[#1B4332]/20 bg-[#1B4332]/[0.06] px-3.5 py-2 text-xs font-semibold text-[#1B4332]">
              <span>My Fee Ledger:</span>
              <span className="text-[#1E293B]">
                {bundle.classes[0]?.name || bundle.students[0]?.section || 'My Class'}
              </span>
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
              {hasScopeFilter && (
                <button
                  type="button"
                  onClick={() => {
                    setFilterGradeLevel('all');
                    setFilterSectionId('all');
                  }}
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
            {(['all', 'paid', 'partial', 'unpaid', 'overdue'] as const).map((status) => (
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

          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-[#526071] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search student, ID, or invoice..."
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
      </div>

      {/* Invoices Table */}
      <div className="bg-white rounded-2xl border border-[#E5DFD3] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#E5DFD3] bg-[#FAF8F4] text-[11px] font-semibold text-[#526071]">
                <th className="py-3 px-4">Student</th>
                <th className="py-3 px-4">Invoice</th>
                <th className="py-3 px-4">Due Date</th>
                <th className="py-3 px-4 text-right">Total</th>
                <th className="py-3 px-4 text-right">Paid</th>
                <th className="py-3 px-4 text-right">Remaining</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody key={`fees-${filterStatus}`} className="divide-y divide-[#E5DFD3] text-sm animate-fade-in">
              {filteredInvoices.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 px-4 text-center space-y-2.5">
                    <div className="text-xs font-semibold text-[#1E293B]">
                      {bundle.fees.length === 0
                        ? 'No fee invoices issued yet'
                        : 'No invoices match your filter'}
                    </div>
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      {(filterStatus !== 'all' || searchQuery) && (
                        <button
                          type="button"
                          onClick={() => {
                            setFilterStatus('all');
                            setSearchQuery('');
                          }}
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
                  const stu = bundle.students.find((s) => s.id === inv.studentId);
                  const disc = getFeeDiscount(inv);
                  const balance = getFeeRemaining(inv);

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
                          <div className="font-mono text-xs text-[#526071]">{stu?.admissionNo}</div>
                        </button>
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-medium text-[#1E293B]">{inv.title}</div>
                        <div className="text-xs text-[#526071]">{inv.term}</div>
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-[#526071] tabular-nums whitespace-nowrap">
                        {inv.dueDate}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                        <div>{formatCurrency(inv.amountDue)}</div>
                        {disc > 0 && (
                          <div className="text-[11px] text-[#1B4332]">-{formatCurrency(disc)} disc</div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                        <div className="font-semibold text-[#1B4332]">{formatCurrency(inv.amountPaid)}</div>
                        {(inv.paidBy || inv.paymentMethod) && inv.amountPaid > 0 && (
                          <div className="text-[11px] font-sans text-[#526071] max-w-[120px] truncate ml-auto">
                            {inv.paidBy ? inv.paidBy : inv.paymentMethod}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                        <span className={balance > 0 ? 'font-semibold text-amber-700' : 'text-[#526071]'}>
                          {formatCurrency(balance)}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-xs font-semibold">
                        {inv.status === 'paid' && <span className="text-[#16A34A]">Paid</span>}
                        {inv.status === 'partial' && <span className="text-amber-700">Partial</span>}
                        {inv.status === 'unpaid' && <span className="text-[#526071]">Unpaid</span>}
                        {inv.status === 'overdue' && <span className="text-red-700">Overdue</span>}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center gap-2">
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
                              className="inline-flex items-center gap-1 rounded-lg border border-[#E5DFD3] px-2.5 py-1.5 text-xs font-semibold text-[#1E293B] hover:bg-[#FAF8F4]"
                            >
                              <Edit3 className="w-3.5 h-3.5 text-[#1B4332]" />
                              <span>Edit</span>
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
                              className="inline-flex items-center gap-1 rounded-lg border border-[#E5DFD3] px-2.5 py-1.5 text-xs font-semibold text-[#1B4332] hover:bg-[#FAF8F4]"
                            >
                              <MessageCircle className="w-3.5 h-3.5" />
                              <span>Remind</span>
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
