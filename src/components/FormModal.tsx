import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useAnimatedPresence, useBodyScrollLock } from '../hooks/useAnimatedPresence';
import { useSystemBack } from '../hooks/useSystemBack';

export interface FormModalProps {
  open?: boolean;
  isOpen?: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  size?: 'md' | 'lg' | 'xl' | '2xl';
  children: React.ReactNode;
}

const SIZE_CLASS: Record<NonNullable<FormModalProps['size']>, string> = {
  md: 'max-w-lg',
  lg: 'max-w-2xl',
  xl: 'max-w-3xl',
  '2xl': 'max-w-5xl',
};

export const FormModal: React.FC<FormModalProps> = ({
  open,
  isOpen,
  title,
  subtitle,
  onClose,
  size = 'lg',
  children,
}) => {
  const visible = Boolean(open ?? isOpen);
  const { mounted, backdropClass, panelClass } = useAnimatedPresence(visible);
  useBodyScrollLock(mounted);
  useSystemBack(visible, onClose, 60);

  useEffect(() => {
    if (!visible) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [visible, onClose]);

  if (!mounted || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className={`fixed inset-0 z-[55] bg-slate-900/50 backdrop-blur-sm flex items-start sm:items-center justify-center p-3 sm:p-5 overflow-y-auto no-print ${backdropClass}`}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="edunex-form-modal-title"
    >
      <div
        className={`my-auto w-full ${SIZE_CLASS[size]} max-h-[90dvh] flex flex-col rounded-2xl bg-[#FAF8F4] border border-[#E5DFD3] shadow-2xl overflow-hidden ${panelClass}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="shrink-0 bg-white border-b border-[#E5DFD3] px-5 sm:px-6 py-4 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3
              id="edunex-form-modal-title"
              className="font-display text-lg font-semibold text-[#1E293B] truncate"
            >
              {title}
            </h3>
            {subtitle && (
              <p className="text-xs text-[#526071] mt-0.5 leading-relaxed">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 p-2 rounded-lg text-[#526071] hover:bg-[#F3EFE6] hover:text-[#1E293B] transition-colors min-w-[36px] min-h-[36px] flex items-center justify-center"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="overflow-y-auto p-5 sm:p-6 bg-[#FAF8F4]">{children}</div>
      </div>
    </div>,
    document.body
  );
};
