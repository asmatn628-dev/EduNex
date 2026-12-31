import React from 'react';
import {
  WHATSAPP_SUPPORT_DISPLAY,
  buildSupportWhatsAppUrl,
} from '../utils/support';

export const WhatsAppIcon: React.FC<{ className?: string }> = ({
  className = 'w-4 h-4',
}) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    aria-hidden="true"
  >
    <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
    <path d="M9.5 9.2c.2-.4.5-.5.8-.5h.4c.2 0 .4.1.5.4l.6 1.4c.1.2 0 .4-.1.6l-.5.6c-.1.1-.1.3 0 .5.4.8 1.1 1.5 1.9 1.9.2.1.4.1.5 0l.6-.5c.2-.1.4-.2.6-.1l1.4.6c.3.1.4.3.4.5v.4c0 .3-.1.6-.5.8-.5.3-1.2.4-2 .1-1.9-.6-3.7-2.4-4.3-4.3-.3-.8-.2-1.5.1-2z" />
  </svg>
);

interface WhatsAppSupportButtonProps {
  label?: string;
  showNumber?: boolean;
  message?: string;
  variant?: 'primary' | 'secondary' | 'subtle' | 'dark-surface';
  size?: 'sm' | 'md';
  className?: string;
  testId?: string;
}

export const WhatsAppSupportButton: React.FC<WhatsAppSupportButtonProps> = ({
  label = 'WhatsApp Support',
  showNumber = false,
  message,
  variant = 'secondary',
  size = 'sm',
  className = '',
  testId,
}) => {
  const href = buildSupportWhatsAppUrl(message);

  const variantClasses =
    variant === 'primary'
      ? 'bg-[#15803D] hover:bg-[#166534] text-white border border-[#15803D] shadow-xs'
      : variant === 'dark-surface'
        ? 'bg-[#16A34A] hover:bg-[#15803D] text-white border border-[#4ADE80]/30 shadow-xs'
        : variant === 'subtle'
          ? 'border border-[#E5DFD3] bg-[#FAF8F4] hover:border-[#15803D]/40 hover:bg-emerald-50/70 text-[#1E293B]'
          : 'border border-[#15803D]/30 bg-white hover:bg-emerald-50 text-[#14532D]';

  const sizeClasses =
    size === 'md'
      ? 'px-4 py-2.5 text-xs sm:text-sm min-h-[42px] rounded-xl'
      : 'px-3 py-2 text-xs min-h-[38px] rounded-xl';

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      data-testid={testId}
      aria-label={`${label} on WhatsApp (${WHATSAPP_SUPPORT_DISPLAY})`}
      className={`inline-flex items-center gap-2 font-semibold transition-colors whitespace-nowrap cursor-pointer ${variantClasses} ${sizeClasses} ${className}`}
    >
      <WhatsAppIcon
        className={`w-4 h-4 shrink-0 ${
          variant === 'primary' || variant === 'dark-surface'
            ? 'text-white'
            : 'text-[#15803D]'
        }`}
      />
      <span>{label}</span>
      {showNumber && (
        <span
          className={`font-mono text-[11px] font-semibold tabular-nums ${
            variant === 'primary' || variant === 'dark-surface'
              ? 'text-emerald-100'
              : 'text-[#526071]'
          }`}
        >
          {WHATSAPP_SUPPORT_DISPLAY}
        </span>
      )}
    </a>
  );
};
