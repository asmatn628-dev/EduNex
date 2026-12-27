import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  CheckCircle2,
  Copy,
  MessageCircle,
  RotateCcw,
  X,
} from 'lucide-react';
import {
  buildReminderDigestText,
  buildReminderSentStorageKey,
  filterActionableReminders,
  type ReminderCategory,
  type ReminderQueueItem,
} from '../utils/reminders';
import { useAnimatedPresence, useBodyScrollLock } from '../hooks/useAnimatedPresence';

interface ReminderQueueModalProps {
  open: boolean;
  instituteId: string;
  instituteName: string;
  category: ReminderCategory;
  title: string;
  subtitle: string;
  dateIso: string;
  items: ReminderQueueItem[];
  onClose: () => void;
}

function loadSentIds(storageKey: string): Set<string> {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return new Set(parsed.filter((v): v is string => typeof v === 'string'));
    }
  } catch {
    // Ignore storage read issues
  }
  return new Set();
}

export const ReminderQueueModal: React.FC<ReminderQueueModalProps> = ({
  open,
  instituteId,
  instituteName,
  category,
  title,
  subtitle,
  dateIso,
  items,
  onClose,
}) => {
  const storageKey = useMemo(
    () => buildReminderSentStorageKey(instituteId, category, dateIso),
    [instituteId, category, dateIso]
  );
  const [sentIds, setSentIds] = useState<Set<string>>(() => loadSentIds(storageKey));
  const [view, setView] = useState<'pending' | 'sent'>('pending');
  const [copiedDigest, setCopiedDigest] = useState(false);
  const { mounted, backdropClass, panelClass } = useAnimatedPresence(open);
  useBodyScrollLock(mounted);

  useEffect(() => {
    if (open) {
      setSentIds(loadSentIds(storageKey));
      setView('pending');
      setCopiedDigest(false);
    }
  }, [open, storageKey]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  const persistSent = (next: Set<string>) => {
    setSentIds(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify(Array.from(next)));
    } catch {
      // Ignore quota errors
    }
  };

  const markSent = (id: string) => {
    const next = new Set(sentIds);
    next.add(id);
    persistSent(next);
  };

  const unmarkSent = (id: string) => {
    const next = new Set(sentIds);
    next.delete(id);
    persistSent(next);
  };

  const resetAllSent = () => {
    persistSent(new Set());
  };

  const { pending, sent, missingPhoneCount } = useMemo(
    () => filterActionableReminders(items, sentIds),
    [items, sentIds]
  );

  const visibleItems = view === 'pending' ? pending : sent;

  const handleCopyDigest = () => {
    const text = buildReminderDigestText(instituteName, title, visibleItems);
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedDigest(true);
    window.setTimeout(() => setCopiedDigest(false), 1800);
  };

  if (!mounted || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className={`fixed inset-0 z-[90] flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-[2px] ${backdropClass}`}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`w-full max-w-2xl max-h-[88dvh] bg-[#FAF8F4] rounded-2xl border border-[#E5DFD3] shadow-2xl flex flex-col overflow-hidden ${panelClass}`}
      >
        <div className="px-6 py-4 bg-white border-b border-[#E5DFD3] flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 className="font-display text-lg font-semibold text-[#1E293B] truncate">
              {title}
            </h2>
            <p className="text-xs text-[#526071] mt-0.5">{subtitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close reminder queue"
            className="p-1.5 rounded-lg text-[#526071] hover:bg-[#F3EFE6] hover:text-[#1E293B]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-6 py-3 bg-white/70 border-b border-[#E5DFD3] flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex rounded-xl bg-[#F3EFE6] p-1 border border-[#E5DFD3]">
            <button
              type="button"
              onClick={() => setView('pending')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors tabular-nums ${
                view === 'pending' ? 'bg-white text-[#1B4332] shadow-sm' : 'text-[#526071]'
              }`}
            >
              Pending ({pending.length})
            </button>
            <button
              type="button"
              onClick={() => setView('sent')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors tabular-nums ${
                view === 'sent' ? 'bg-white text-[#1B4332] shadow-sm' : 'text-[#526071]'
              }`}
            >
              Sent ({sent.length})
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {missingPhoneCount > 0 && (
              <span className="text-[11px] text-amber-800 font-medium">
                {missingPhoneCount} missing phone
              </span>
            )}
            <button
              type="button"
              onClick={handleCopyDigest}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-3 py-1.5 text-xs font-semibold text-[#1E293B]"
            >
              {copiedDigest ? (
                <Check className="w-3.5 h-3.5 text-[#1B4332]" />
              ) : (
                <Copy className="w-3.5 h-3.5 text-[#1B4332]" />
              )}
              <span>{copiedDigest ? 'Copied Digest' : 'Copy Digest'}</span>
            </button>
            {sent.length > 0 && (
              <button
                type="button"
                onClick={resetAllSent}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-2.5 py-1.5 text-xs font-semibold text-[#526071]"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset</span>
              </button>
            )}
          </div>
        </div>

        <div
          key={`reminder-view-${view}`}
          className="flex-1 overflow-y-auto overscroll-contain p-5 space-y-3 edunex-tab-enter"
        >
          {visibleItems.length === 0 ? (
            <div className="bg-white rounded-2xl border border-[#E5DFD3] p-8 text-center space-y-2">
              <CheckCircle2 className="w-8 h-8 text-[#1B4332] mx-auto opacity-75" />
              <div className="text-sm font-semibold text-[#1E293B]">
                {view === 'pending'
                  ? 'All reminders for this view are handled.'
                  : 'No reminders marked sent yet today.'}
              </div>
              <p className="text-xs text-[#526071]">
                {view === 'pending'
                  ? 'Switch to Sent to review or reset items.'
                  : 'Click Send on WhatsApp to open a pre-filled guardian message.'}
              </p>
            </div>
          ) : (
            visibleItems.map((item) => (
              <div
                key={item.id}
                className="bg-white rounded-xl border border-[#E5DFD3] p-4 flex flex-col sm:flex-row sm:items-start justify-between gap-3"
              >
                <div className="min-w-0 space-y-1 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-[#1E293B] truncate">
                      {item.studentName}
                    </span>
                    <span className="text-xs text-[#526071]">{item.classLabel}</span>
                    <span className="text-xs font-mono font-semibold text-amber-800 tabular-nums">
                      {item.badgeText}
                    </span>
                  </div>
                  <div className="text-xs text-[#526071]">
                    Guardian: <strong className="text-[#1E293B]">{item.guardianName}</strong> ·{' '}
                    {item.phone ? (
                      <span className="font-mono tabular-nums">{item.phone}</span>
                    ) : (
                      <span className="text-amber-700 font-medium">No phone on record</span>
                    )}
                  </div>
                  <p className="text-xs text-[#526071] leading-relaxed pt-1">{item.message}</p>
                </div>

                <div className="flex sm:flex-col items-center sm:items-end gap-2 shrink-0">
                  {item.whatsappUrl && (
                    <a
                      href={item.whatsappUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => markSent(item.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B4332] hover:bg-[#2D6A4F] px-3 py-2 text-xs font-semibold text-[#FAF8F4] whitespace-nowrap"
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      <span>Send WhatsApp</span>
                    </a>
                  )}
                  {sentIds.has(item.id) ? (
                    <button
                      type="button"
                      onClick={() => unmarkSent(item.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#E5DFD3] bg-[#FAF8F4] hover:bg-[#F3EFE6] px-2.5 py-1.5 text-xs font-medium text-[#526071]"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Move to Pending</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => markSent(item.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-2.5 py-1.5 text-xs font-medium text-[#1E293B]"
                    >
                      <Check className="w-3 h-3 text-[#1B4332]" />
                      <span>Mark Sent</span>
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};
