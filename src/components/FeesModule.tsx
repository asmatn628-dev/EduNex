import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Edit3,
  FileDown,
  MessageCircle,
  Plus,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import type { FeeInvoice, InstituteBundle, UserRole } from '../types/school';
import { buildWhatsAppLink, formatCurrency } from '../utils/grading';
import { downloadCsv } from '../utils/csv';
import { getOrderedClassLabels } from '../utils/classLevels';
import { groupStudentsBySection } from '../utils/rollNo';
import { exportFeeLedgerPdf, exportFeeReceiptPdf } from '../services/pdfGenerator';
import type { PdfDesignSettings } from '../types/pdfTheme';
import { FormModal } from './FormModal';
import { PdfExportButton } from './PdfExportButton';
import { ReminderQueueModal } from './ReminderQueueModal';
import { buildFeeReminderQueue } from '../utils/reminders';
import type { QuickAddCreatedResult, QuickAddEntityMode } from './QuickAddEntityModal';

interface FeesModuleProps {
  bundle: InstituteBundle;
  effectiveRole: UserRole;
  onSaveFee: (fee: Partial<FeeInvoice>) => void;
  onRecordPayment: (invoiceId: string, amount: number, method: string) => void;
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
  onOpenStudent,
  onQuickAdd,
}) => {
  const isAdmin = effectiveRole === 'admin';
  const isTeacher = effectiveRole === 'teacher';
  const isStudent = effectiveRole === 'student';
  const canManageFees = isAdmin || isTeacher;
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
  const [title, setTitle] = useState('Term 3 Tuition & Lab Fee');
  const [term, setTerm] = useState('Term 3');
  const [amountDue, setAmountDue] = useState('1450');
  const [dueDate, setDueDate] = useState(getDefaultDueDate);

  const [payingInvoiceId, setPayingInvoiceId] = useState<string | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState('Bank Transfer');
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

  const totalDue = scopedInvoices.reduce((a, f) => a + f.amountDue, 0);
  const totalPaid = scopedInvoices.reduce((a, f) => a + f.amountPaid, 0);
  const totalOutstanding = Math.max(0, totalDue - totalPaid);
  const collectionPct = totalDue > 0 ? Math.min(100, Math.round((totalPaid / totalDue) * 100)) : 0;
  const overdueCount = statusCounts.overdue;
  const hasScopeFilter = filterGradeLevel !== 'all' || filterSectionId !== 'all';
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
  const payingRemaining = payingInvoice
    ? Math.max(0, payingInvoice.amountDue - payingInvoice.amountPaid)
    : 0;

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
    setTitle('Term 3 Tuition & Lab Fee');
    setTerm('Term 3');
    setAmountDue(
      defaultStu?.monthlyFee && defaultStu.monthlyFee > 0
        ? String(defaultStu.monthlyFee)
        : '1450'
    );
    setDueDate(getDefaultDueDate());
    setShowAddInvoice(true);
  };

  const openEditInvoice = (inv: FeeInvoice) => {
    setEditingFeeId(inv.id);
    setEditingAmountPaid(inv.amountPaid);
    setStudentId(inv.studentId);
    setTitle(inv.title);
    setTerm(inv.term || 'Term 3');
    setAmountDue(String(inv.amountDue));
    setDueDate(inv.dueDate);
    setShowAddInvoice(true);
  };

  const handleCreateInvoice = (e: React.FormEvent) => {
    e.preventDefault();
    if (!studentId || !title.trim()) return;
    const due = Math.max(1, Number(amountDue));
    const paid = editingFeeId ? editingAmountPaid : 0;
    const nextStatus: FeeInvoice['status'] =
      paid >= due ? 'paid' : paid > 0 ? 'partial' : 'unpaid';
    onSaveFee({
      id: editingFeeId || undefined,
      studentId,
      title: title.trim(),
      term: term.trim() || 'Term 3',
      amountDue: due,
      amountPaid: paid,
      dueDate,
      status: nextStatus,
    });
    setEditingFeeId(null);
    setShowAddInvoice(false);
  };

  const handleConfirmPayment = (e: React.FormEvent) => {
    e.preventDefault();
    if (!payingInvoiceId) return;
    const amt = Number(payAmount);
    if (amt > 0) {
      onRecordPayment(payingInvoiceId, amt, payMethod);
    }
    setPayingInvoiceId(null);
    setPayAmount('');
  };

  const handleExportCsv = () => {
    const rows = filteredInvoices.map((inv) => {
      const stu = bundle.students.find((s) => s.id === inv.studentId);
      return [
        stu?.admissionNo || '',
        stu?.fullName || 'Student',
        inv.title,
        inv.term,
        inv.dueDate,
        inv.amountDue,
        inv.amountPaid,
        Math.max(0, inv.amountDue - inv.amountPaid),
        inv.status,
      ];
    });
    downloadCsv(
      `${bundle.institute.code.toLowerCase()}-fee-ledger`,
      ['Admission No', 'Student', 'Invoice', 'Term', 'Due Date', 'Billed', 'Paid', 'Balance', 'Status'],
      rows
    );
  };

  const handleExportPdf = (designOverride?: PdfDesignSettings) => {
    const billed = filteredInvoices.reduce((a, f) => a + f.amountDue, 0);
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
          amountDue: inv.amountDue,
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

        <div className="flex flex-wrap items-center gap-2.5">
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

      {/* KPI Summary */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border border-[#E5DFD3] p-5 card-interactive">
          <div className="text-xs text-[#526071]">Total Billed</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-[#1E293B] tabular-nums">
            {formatCurrency(totalDue)}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-[#E5DFD3] p-5 card-interactive">
          <div className="text-xs text-[#526071]">Collected</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-[#16A34A] tabular-nums">
            {formatCurrency(totalPaid)}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-[#E5DFD3] p-5 card-interactive">
          <div className="text-xs text-[#526071]">Outstanding Balance</div>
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
              <label className="block text-xs font-medium text-[#526071] mb-1">Amount (Rs)</label>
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
              <label className="block text-xs font-medium text-[#526071] mb-1">Due Date</label>
              <input
                type="date"
                required
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm font-mono"
              />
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

      {/* Record Payment Pop-Up Modal */}
      <FormModal
        isOpen={Boolean(payingInvoiceId) && isAdmin}
        onClose={() => {
          setPayingInvoiceId(null);
          setPayAmount('');
        }}
        title="Record Fee Payment"
        subtitle={payingInvoice?.title || undefined}
        size="md"
      >
        <form onSubmit={handleConfirmPayment} className="space-y-4">
          {payingInvoice && (
            <div className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] p-3.5 grid grid-cols-3 gap-2 text-xs">
              <div>
                <div className="text-[#526071]">Billed</div>
                <div className="mt-0.5 font-mono font-semibold text-[#1E293B] tabular-nums">
                  {formatCurrency(payingInvoice.amountDue)}
                </div>
              </div>
              <div>
                <div className="text-[#526071]">Paid</div>
                <div className="mt-0.5 font-mono font-semibold text-[#16A34A] tabular-nums">
                  {formatCurrency(payingInvoice.amountPaid)}
                </div>
              </div>
              <div>
                <div className="text-[#526071]">Remaining</div>
                <div className="mt-0.5 font-mono font-semibold text-amber-700 tabular-nums">
                  {formatCurrency(payingRemaining)}
                </div>
              </div>
            </div>
          )}

          <div>
            <div className="flex items-center justify-between gap-2 mb-1">
              <label className="block text-xs font-medium text-[#526071]">
                Payment Amount (Rs)
              </label>
              {payingRemaining > 0 && (
                <div className="flex items-center gap-2 text-[11px] font-semibold">
                  <button
                    type="button"
                    onClick={() => setPayAmount(String(payingRemaining))}
                    className="text-[#1B4332] hover:underline"
                  >
                    Full Balance
                  </button>
                  {payingRemaining >= 2 && (
                    <button
                      type="button"
                      onClick={() => setPayAmount(String(Math.round(payingRemaining / 2)))}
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
              min={1}
              required
              value={payAmount}
              onChange={(e) => setPayAmount(e.target.value)}
              className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#526071] mb-1">
              Payment Method
            </label>
            <select
              value={payMethod}
              onChange={(e) => setPayMethod(e.target.value)}
              className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
            >
              <option value="Bank Transfer">Bank Transfer</option>
              <option value="Card">Card</option>
              <option value="Cash">Cash</option>
              <option value="Check">Check</option>
            </select>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => {
                setPayingInvoiceId(null);
                setPayAmount('');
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
                <th className="py-3 px-4 text-right">Billed</th>
                <th className="py-3 px-4 text-right">Paid</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody key={`fees-${filterStatus}`} className="divide-y divide-[#E5DFD3] text-sm animate-fade-in">
              {filteredInvoices.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 px-4 text-center space-y-2.5">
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
                  const balance = Math.max(0, inv.amountDue - inv.amountPaid);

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
                      <td className="py-3 px-4 font-mono text-xs text-[#526071] tabular-nums">
                        {inv.dueDate}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">
                        {formatCurrency(inv.amountDue)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs font-semibold text-[#1B4332] tabular-nums">
                        {formatCurrency(inv.amountPaid)}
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
                              onClick={() => {
                                setPayingInvoiceId(inv.id);
                                setPayAmount(String(balance));
                              }}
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
