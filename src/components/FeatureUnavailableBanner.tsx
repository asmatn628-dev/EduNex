import React from 'react';
import { Clock, PauseCircle } from 'lucide-react';

interface FeatureUnavailableCardProps {
  title: string;
  description?: string;
  onAction?: () => void;
  actionLabel?: string;
}

export const FeatureUnavailableCard: React.FC<FeatureUnavailableCardProps> = ({
  title,
  description,
  onAction,
  actionLabel = 'Back to Overview',
}) => {
  return (
    <div
      data-testid="feature-unavailable-card"
      className="max-w-xl mx-auto my-8 rounded-2xl border border-[#E5DFD3] bg-white p-6 sm:p-8 text-center space-y-4 shadow-xs"
    >
      <div className="w-12 h-12 rounded-2xl bg-amber-50 border border-amber-200 text-amber-800 flex items-center justify-center mx-auto">
        <PauseCircle className="w-6 h-6" />
      </div>
      <div className="space-y-1.5">
        <div className="inline-flex items-center gap-1.5 rounded-md border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-amber-900">
          <Clock className="w-3 h-3" />
          <span>Temporarily Unavailable</span>
        </div>
        <h2 className="font-display text-xl sm:text-2xl font-semibold text-[#1E293B]">
          {title}
        </h2>
        <p className="text-sm text-[#526071] leading-relaxed">
          {description ||
            'This feature has been temporarily paused across the platform by the EduNex administrator. Your existing campus records remain safe and intact.'}
        </p>
      </div>
      {onAction && (
        <div className="pt-1">
          <button
            type="button"
            onClick={onAction}
            className="inline-flex items-center justify-center rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-5 py-2.5 text-xs font-semibold text-[#FAF8F4] transition-colors min-h-[40px] cursor-pointer"
          >
            {actionLabel}
          </button>
        </div>
      )}
    </div>
  );
};

interface FeatureUnavailableBannerProps {
  title?: string;
  message: string;
  compact?: boolean;
}

export const FeatureUnavailableBanner: React.FC<FeatureUnavailableBannerProps> = ({
  title = 'Temporarily Unavailable',
  message,
  compact = false,
}) => {
  return (
    <div
      data-testid="feature-unavailable-banner"
      className={`rounded-xl border border-amber-200 bg-amber-50 text-amber-950 flex items-start gap-2.5 ${
        compact ? 'px-3 py-2 text-[11px]' : 'px-3.5 py-3 text-xs'
      }`}
    >
      <PauseCircle
        className={`${compact ? 'w-3.5 h-3.5 mt-0.5' : 'w-4 h-4 mt-0.5'} text-amber-700 shrink-0`}
      />
      <div className="min-w-0">
        <div className="font-semibold text-amber-950">{title}</div>
        <div className="text-amber-900 mt-0.5 leading-relaxed">{message}</div>
      </div>
    </div>
  );
};
