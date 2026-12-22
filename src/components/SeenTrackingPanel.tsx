import React, { useMemo, useState } from 'react';
import {
  Check,
  CheckCheck,
  ChevronDown,
  ChevronUp,
  Clock,
  Eye,
  MessageCircle,
} from 'lucide-react';
import type { SeenReceipt, StudentRecord, UserRole } from '../types/school';
import { buildWhatsAppLink } from '../utils/grading';
import { sortStudentsByRollNo } from '../utils/rollNo';

export interface SeenStats {
  seen: Array<{ student: StudentRecord; receipt: SeenReceipt }>;
  pending: StudentRecord[];
  seenCount: number;
  pendingCount: number;
  total: number;
  pct: number;
}

export function computeSeenStats(
  students: StudentRecord[],
  seenBy?: Record<string, SeenReceipt>
): SeenStats {
  const sorted = [...students].sort(sortStudentsByRollNo);
  const seen: Array<{ student: StudentRecord; receipt: SeenReceipt }> = [];
  const pending: StudentRecord[] = [];
  const map = seenBy || {};

  for (const stu of sorted) {
    const receipt = map[stu.id];
    if (receipt?.seenAt) {
      seen.push({ student: stu, receipt });
    } else {
      pending.push(stu);
    }
  }

  const total = sorted.length;
  const seenCount = seen.length;
  const pendingCount = pending.length;
  const pct = total > 0 ? Math.min(100, Math.round((seenCount / total) * 100)) : 0;

  return { seen, pending, seenCount, pendingCount, total, pct };
}

export function formatSeenTimestamp(iso?: string): string {
  if (!iso) return '';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso.slice(0, 16);
  try {
    return dt.toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  } catch {
    return iso.slice(0, 16).replace('T', ' ');
  }
}

interface SeenStatusActionProps {
  effectiveRole: UserRole;
  targetStudents: StudentRecord[];
  seenBy?: Record<string, SeenReceipt>;
  onMarkSeen: (studentId: string) => void;
  compact?: boolean;
}

export const SeenStatusAction: React.FC<SeenStatusActionProps> = ({
  effectiveRole,
  targetStudents,
  seenBy,
  onMarkSeen,
  compact = false,
}) => {
  const map = seenBy || {};
  if (targetStudents.length === 0) return null;

  const unseenStudents = targetStudents.filter((s) => !map[s.id]?.seenAt);
  const seenEntries = targetStudents
    .map((s) => ({ student: s, receipt: map[s.id] }))
    .filter((entry): entry is { student: StudentRecord; receipt: SeenReceipt } =>
      Boolean(entry.receipt?.seenAt)
    );

  // Single student view (standard student or single-child parent in this class)
  if (targetStudents.length === 1) {
    const stu = targetStudents[0];
    const receipt = map[stu.id];
    if (receipt?.seenAt) {
      return (
        <span
          className={`inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 text-[#16A34A] font-semibold ${
            compact ? 'px-2.5 py-1.5 text-[11px]' : 'px-3 py-2 text-xs min-h-[38px]'
          }`}
          title={`Marked seen by ${receipt.seenByName || receipt.seenByRole} on ${formatSeenTimestamp(receipt.seenAt)}`}
        >
          <CheckCheck className="w-3.5 h-3.5 shrink-0" />
          <span className="whitespace-nowrap">
            Seen · {formatSeenTimestamp(receipt.seenAt)}
          </span>
        </span>
      );
    }

    return (
      <button
        type="button"
        onClick={() => onMarkSeen(stu.id)}
        className={`inline-flex items-center gap-1.5 rounded-lg border border-[#1B4332] bg-[#1B4332] hover:bg-[#2D6A4F] text-[#FAF8F4] font-semibold transition-colors whitespace-nowrap ${
          compact ? 'px-2.5 py-1.5 text-[11px]' : 'px-3.5 py-2 text-xs min-h-[38px]'
        }`}
      >
        <Check className="w-3.5 h-3.5 shrink-0" />
        <span>{effectiveRole === 'parent' ? 'Mark as Seen' : 'Mark Seen'}</span>
      </button>
    );
  }

  // Multi-child parent in the same class section
  if (unseenStudents.length === 0) {
    const latestSeen = seenEntries[0]?.receipt;
    return (
      <span
        className={`inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 text-[#16A34A] font-semibold ${
          compact ? 'px-2.5 py-1.5 text-[11px]' : 'px-3 py-2 text-xs min-h-[38px]'
        }`}
      >
        <CheckCheck className="w-3.5 h-3.5 shrink-0" />
        <span className="whitespace-nowrap">
          All {targetStudents.length} Seen
          {latestSeen?.seenAt ? ` · ${formatSeenTimestamp(latestSeen.seenAt)}` : ''}
        </span>
      </span>
    );
  }

  return (
    <button
      type="button"
      onClick={() => {
        for (const s of unseenStudents) onMarkSeen(s.id);
      }}
      className={`inline-flex items-center gap-1.5 rounded-lg border border-[#1B4332] bg-[#1B4332] hover:bg-[#2D6A4F] text-[#FAF8F4] font-semibold transition-colors whitespace-nowrap ${
        compact ? 'px-2.5 py-1.5 text-[11px]' : 'px-3.5 py-2 text-xs min-h-[38px]'
      }`}
      title={`Mark seen for: ${unseenStudents.map((s) => s.fullName).join(', ')}`}
    >
      <Check className="w-3.5 h-3.5 shrink-0" />
      <span>
        Mark Seen ({seenEntries.length}/{targetStudents.length})
      </span>
    </button>
  );
};

interface SeenSummaryToggleProps {
  students: StudentRecord[];
  seenBy?: Record<string, SeenReceipt>;
  isOpen: boolean;
  onToggle: () => void;
  compact?: boolean;
}

export const SeenSummaryToggle: React.FC<SeenSummaryToggleProps> = ({
  students,
  seenBy,
  isOpen,
  onToggle,
  compact = false,
}) => {
  const stats = useMemo(() => computeSeenStats(students, seenBy), [students, seenBy]);

  return (
    <button
      type="button"
      onClick={onToggle}
      className={`inline-flex items-center gap-1.5 rounded-lg border font-semibold transition-colors whitespace-nowrap ${
        isOpen
          ? 'border-[#1B4332] bg-[#1B4332]/[0.08] text-[#1B4332]'
          : stats.pendingCount > 0 && stats.total > 0
          ? 'border-amber-200 bg-amber-50/70 text-amber-900 hover:bg-amber-50'
          : 'border-[#E5DFD3] bg-[#FAF8F4] text-[#1E293B] hover:bg-[#F3EFE6]'
      } ${compact ? 'px-2.5 py-1.5 text-[11px]' : 'px-3 py-2 text-xs min-h-[38px]'}`}
      title="View who has seen and who is pending"
    >
      <Eye className="w-3.5 h-3.5 shrink-0" />
      <span className="font-mono tabular-nums">
        Seen {stats.seenCount}/{stats.total}
      </span>
      {stats.pendingCount > 0 && (
        <span className="font-normal text-amber-800">· {stats.pendingCount} Pending</span>
      )}
      {isOpen ? (
        <ChevronUp className="w-3.5 h-3.5 shrink-0" />
      ) : (
        <ChevronDown className="w-3.5 h-3.5 shrink-0" />
      )}
    </button>
  );
};

interface SeenTrackingPanelProps {
  instituteName: string;
  itemLabel: string; // e.g., "Homework: Fractions Worksheet" or "Class Test: Unit 2 Math"
  students: StudentRecord[];
  seenBy?: Record<string, SeenReceipt>;
  onOpenStudent?: (studentId: string) => void;
}

export const SeenTrackingPanel: React.FC<SeenTrackingPanelProps> = ({
  instituteName,
  itemLabel,
  students,
  seenBy,
  onOpenStudent,
}) => {
  const stats = useMemo(() => computeSeenStats(students, seenBy), [students, seenBy]);
  const [tab, setTab] = useState<'pending' | 'seen'>(
    stats.pendingCount > 0 ? 'pending' : 'seen'
  );

  return (
    <div className="pt-3 border-t border-[#E5DFD3] space-y-3 animate-slide-down">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3 min-w-0">
          <span className="text-[11px] font-semibold text-[#526071]">
            Parent &amp; Student Seen Status
          </span>
          <div className="hidden sm:flex items-center gap-2">
            <div className="w-24 h-1.5 rounded-full bg-[#F3EFE6] overflow-hidden">
              <div
                className="h-full rounded-full bg-[#16A34A] transition-all duration-300"
                style={{ width: `${stats.pct}%` }}
              />
            </div>
            <span className="font-mono text-[11px] font-semibold text-[#1E293B] tabular-nums">
              {stats.pct}%
            </span>
          </div>
        </div>

        <div className="inline-flex items-center gap-1 p-0.5 rounded-lg bg-[#F3EFE6]">
          <button
            type="button"
            onClick={() => setTab('pending')}
            className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap ${
              tab === 'pending'
                ? 'bg-white text-amber-800 shadow-sm'
                : 'text-[#526071] hover:text-[#1E293B]'
            }`}
          >
            Pending ({stats.pendingCount})
          </button>
          <button
            type="button"
            onClick={() => setTab('seen')}
            className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap ${
              tab === 'seen'
                ? 'bg-white text-[#16A34A] shadow-sm'
                : 'text-[#526071] hover:text-[#1E293B]'
            }`}
          >
            Seen ({stats.seenCount})
          </button>
        </div>
      </div>

      {stats.total === 0 ? (
        <div className="rounded-xl bg-[#FAF8F4] px-3.5 py-3 text-xs text-[#526071]">
          No students are enrolled in this class section yet.
        </div>
      ) : tab === 'pending' ? (
        stats.pendingCount === 0 ? (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 text-xs font-medium text-[#16A34A] flex items-center gap-2">
            <CheckCheck className="w-4 h-4 shrink-0" />
            <span>Everyone in this class has seen this item.</span>
          </div>
        ) : (
          <div className="divide-y divide-[#E5DFD3] rounded-xl border border-[#E5DFD3] bg-[#FAF8F4]/60 max-h-60 overflow-y-auto">
            {stats.pending.map((stu) => {
              const phone = stu.guardianPhone || stu.phone || '';
              const waMessage = `Assalam-o-Alaikum / Hello ${stu.guardianName || 'Parent'}, please check ${stu.fullName}'s ${itemLabel} on ${instituteName} and mark it as Seen.`;
              return (
                <div
                  key={stu.id}
                  className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      {onOpenStudent ? (
                        <button
                          type="button"
                          onClick={() => onOpenStudent(stu.id)}
                          className="font-semibold text-[#1E293B] hover:text-[#1B4332] hover:underline truncate"
                        >
                          {stu.fullName}
                        </button>
                      ) : (
                        <span className="font-semibold text-[#1E293B] truncate">
                          {stu.fullName}
                        </span>
                      )}
                      {stu.rollNo && (
                        <span className="font-mono text-[11px] text-[#526071]">
                          Roll {stu.rollNo}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-[#526071] truncate">
                      {stu.guardianName || 'Parent'}
                      {phone ? ` · ${phone}` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                      <Clock className="w-3 h-3" />
                      Pending
                    </span>
                    {phone && (
                      <a
                        href={buildWhatsAppLink(phone, waMessage)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-lg border border-[#E5DFD3] bg-white hover:border-[#1B4332] px-2 py-1 text-[11px] font-semibold text-[#1B4332]"
                        title={`Send WhatsApp reminder to ${stu.guardianName || stu.fullName}`}
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        <span>Remind</span>
                      </a>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )
      ) : stats.seenCount === 0 ? (
        <div className="rounded-xl bg-[#FAF8F4] px-3.5 py-3 text-xs text-[#526071]">
          No parents or students have marked this item as seen yet.
        </div>
      ) : (
        <div className="divide-y divide-[#E5DFD3] rounded-xl border border-[#E5DFD3] bg-[#FAF8F4]/60 max-h-60 overflow-y-auto">
          {stats.seen.map(({ student: stu, receipt }) => (
            <div
              key={stu.id}
              className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  {onOpenStudent ? (
                    <button
                      type="button"
                      onClick={() => onOpenStudent(stu.id)}
                      className="font-semibold text-[#1E293B] hover:text-[#1B4332] hover:underline truncate"
                    >
                      {stu.fullName}
                    </button>
                  ) : (
                    <span className="font-semibold text-[#1E293B] truncate">
                      {stu.fullName}
                    </span>
                  )}
                  {stu.rollNo && (
                    <span className="font-mono text-[11px] text-[#526071]">
                      Roll {stu.rollNo}
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-[#526071] truncate">
                  Seen by{' '}
                  <span className="font-medium text-[#1E293B] capitalize">
                    {receipt.seenByRole}
                  </span>
                  {receipt.seenByName ? ` (${receipt.seenByName})` : ''}
                </div>
              </div>
              <span className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-[#16A34A] shrink-0 tabular-nums">
                <CheckCheck className="w-3.5 h-3.5" />
                {formatSeenTimestamp(receipt.seenAt)}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
