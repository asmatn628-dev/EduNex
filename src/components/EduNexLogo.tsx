import React from 'react';

interface EduNexLogoProps {
  size?: 'xs' | 'sm' | 'md' | 'lg';
  showWordmark?: boolean;
  subtitle?: string;
  tone?: 'dark' | 'light';
  className?: string;
  wordmarkClassName?: string;
}

const SIZE_CLASSES: Record<NonNullable<EduNexLogoProps['size']>, string> = {
  xs: 'w-6 h-6 rounded-md',
  sm: 'w-8 h-8 rounded-lg',
  md: 'w-9 h-9 rounded-xl',
  lg: 'w-11 h-11 rounded-xl',
};

const TEXT_CLASSES: Record<NonNullable<EduNexLogoProps['size']>, string> = {
  xs: 'text-sm',
  sm: 'text-lg',
  md: 'text-xl',
  lg: 'text-2xl',
};

export const EduNexLogo: React.FC<EduNexLogoProps> = ({
  size = 'sm',
  showWordmark = true,
  subtitle,
  tone = 'dark',
  className = '',
  wordmarkClassName = '',
}) => {
  const titleColor = tone === 'light' ? 'text-[#FAF8F4]' : 'text-[#1B4332]';
  const subtitleColor = tone === 'light' ? 'text-[#F0CFA0]' : 'text-[#526071]';

  return (
    <span className={`inline-flex items-center gap-2.5 shrink-0 ${className}`.trim()}>
      <img
        src="/edunex-logo.png"
        alt="EduNex"
        referrerPolicy="no-referrer"
        className={`${SIZE_CLASSES[size]} object-cover shrink-0 shadow-xs ring-1 ring-black/5`}
      />
      {showWordmark && (
        <span className="inline-flex flex-col leading-none min-w-0">
          <span
            className={`font-display font-semibold tracking-tight whitespace-nowrap ${TEXT_CLASSES[size]} ${titleColor} ${wordmarkClassName}`.trim()}
          >
            EduNex
          </span>
          {subtitle && (
            <span className={`text-[11px] font-medium mt-0.5 truncate ${subtitleColor}`}>
              {subtitle}
            </span>
          )}
        </span>
      )}
    </span>
  );
};
