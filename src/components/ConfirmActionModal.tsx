import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, CheckCircle2, Save, Trash2, X } from 'lucide-react';
import { useAnimatedPresence, useBodyScrollLock } from '../hooks/useAnimatedPresence';
import { useSystemBack } from '../hooks/useSystemBack';

export interface ConfirmActionState {
  variant: 'save' | 'delete';
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
}

interface ConfirmActionModalProps extends Partial<ConfirmActionState> {
  open: boolean;
  loading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export const ConfirmActionModal: React.FC<ConfirmActionModalProps> = ({
  open,
  variant = 'save',
  title = 'Confirm Action',
  description = 'Please confirm you want to proceed.',
  confirmLabel,
  cancelLabel = 'Cancel',
  loading = false,
  onConfirm,
  onCancel,
}) => {
  const { mounted, backdropClass, panelClass } = useAnimatedPresence(open);
  useBodyScrollLock(mounted);
  useSystemBack(open && !loading, onCancel, 70);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !loading) {
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, loading, onCancel]);

  if (!mounted || typeof document === 'undefined') return null;

  const isDelete = variant === 'delete';
  const resolvedConfirmLabel = confirmLabel || (isDelete ? 'Delete' : 'Confirm & Save');

  return createPortal(
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="confirm-action-title"
      aria-describedby="confirm-action-desc"
      className={`fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4 overflow-y-auto no-print ${backdropClass}`}
      onClick={() => {
        if (!loading) onCancel();
      }}
    >
      <div
        className={`w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-2xl border border-[#E5DFD3] bg-[#FAF8F4] p-6 shadow-xl my-auto ${panelClass}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div
              className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${
                isDelete
                  ? 'bg-red-50 border-red-200 text-red-700'
                  : 'bg-white border-[#E5DFD3] text-[#1B4332]'
              }`}
            >
              {isDelete ? (
                <AlertTriangle className="w-5 h-5" />
              ) : (
                <CheckCircle2 className="w-5 h-5" />
              )}
            </div>
            <div className="min-w-0">
              <h3
                id="confirm-action-title"
                className="font-display text-lg font-semibold text-[#1E293B]"
              >
                {title}
              </h3>
              <p
                id="confirm-action-desc"
                className="mt-1.5 text-sm leading-relaxed text-[#526071]"
              >
                {description}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={onCancel}
            className="rounded-lg p-1.5 text-[#526071] hover:bg-[#F3EFE6] shrink-0 disabled:opacity-50"
            aria-label="Close confirmation dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="mt-6 flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5">
          <button
            type="button"
            disabled={loading}
            onClick={onCancel}
            className="w-full sm:w-auto rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-4 py-2.5 text-xs font-semibold text-[#1E293B] transition-colors min-h-[40px] disabled:opacity-50"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={onConfirm}
            className={`w-full sm:w-auto inline-flex items-center justify-center gap-1.5 rounded-xl px-5 py-2.5 text-xs font-semibold transition-colors min-h-[40px] disabled:opacity-50 ${
              isDelete
                ? 'bg-red-700 hover:bg-red-800 text-white'
                : 'bg-[#1B4332] hover:bg-[#2D6A4F] text-[#FAF8F4]'
            }`}
          >
            {isDelete ? <Trash2 className="w-3.5 h-3.5" /> : <Save className="w-3.5 h-3.5" />}
            <span>{loading ? 'Processing...' : resolvedConfirmLabel}</span>
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};
