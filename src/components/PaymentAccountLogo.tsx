import React, { useEffect, useState } from 'react';
import { Building2, Smartphone } from 'lucide-react';
import type { PaymentMethod } from '../types/billing';
import { sanitizePaymentLogoUrl } from '../utils/billing';

interface PaymentAccountLogoProps {
  logoUrl?: string;
  label: string;
  method: PaymentMethod;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const SIZE_CLASSES: Record<'sm' | 'md' | 'lg', { box: string; icon: string }> = {
  sm: { box: 'w-6 h-6 rounded-md', icon: 'w-3.5 h-3.5' },
  md: { box: 'w-8 h-8 rounded-lg', icon: 'w-4 h-4' },
  lg: { box: 'w-11 h-11 rounded-xl', icon: 'w-5 h-5' },
};

export const PaymentAccountLogo: React.FC<PaymentAccountLogoProps> = ({
  logoUrl,
  label,
  method,
  size = 'md',
  className = '',
}) => {
  const safeUrl = sanitizePaymentLogoUrl(logoUrl);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [safeUrl]);

  const dims = SIZE_CLASSES[size];
  const FallbackIcon = method === 'bank' ? Building2 : Smartphone;

  return (
    <div
      className={`${dims.box} shrink-0 border border-[#E5DFD3] bg-white flex items-center justify-center overflow-hidden ${className}`}
    >
      {safeUrl && !failed ? (
        <img
          src={safeUrl}
          alt={`${label} logo`}
          className="w-full h-full object-contain p-0.5"
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
        />
      ) : (
        <FallbackIcon className={`${dims.icon} text-[#1B4332]`} />
      )}
    </div>
  );
};
