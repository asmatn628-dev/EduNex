import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  BarChart3,
  CalendarDays,
  Check,
  FileText,
  Layers,
  Mail,
  Receipt,
  ShieldCheck,
  Sparkles,
  Wallet,
} from 'lucide-react';
import campusHeroBanner from '../assets/images/campus_hero_banner_1797767946228.jpg';

export type ShowcasePresetId = 'overview' | 'attendance' | 'fees' | 'exams' | 'security';

interface Tilt3DCardProps {
  children: React.ReactNode;
  className?: string;
  maxTilt?: number;
  dark?: boolean;
}

/**
 * Pointer-driven 3D perspective card with subtle specular sheen.
 * Safely flattens on touch devices and prefers-reduced-motion.
 */
export const Tilt3DCard: React.FC<Tilt3DCardProps> = ({
  children,
  className = '',
  maxTilt = 5.5,
  dark = false,
}) => {
  const ref = useRef<HTMLDivElement>(null);
  const rafRef = useRef<number | null>(null);
  const [tilting, setTilting] = useState(false);

  const canTiltRef = useRef(false);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const fine = window.matchMedia('(hover: hover) and (pointer: fine)');
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => {
      canTiltRef.current = fine.matches && !reduced.matches;
    };
    update();
    fine.addEventListener?.('change', update);
    reduced.addEventListener?.('change', update);
    return () => {
      fine.removeEventListener?.('change', update);
      reduced.removeEventListener?.('change', update);
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const handleMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!canTiltRef.current || !ref.current) return;
      const rect = ref.current.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      const px = (e.clientX - rect.left) / rect.width;
      const py = (e.clientY - rect.top) / rect.height;
      const rx = (0.5 - py) * 2 * maxTilt;
      const ry = (px - 0.5) * 2 * maxTilt;

      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      rafRef.current = requestAnimationFrame(() => {
        const el = ref.current;
        if (!el) return;
        el.style.setProperty('--rx', `${rx.toFixed(2)}deg`);
        el.style.setProperty('--ry', `${ry.toFixed(2)}deg`);
        el.style.setProperty('--gx', `${(px * 100).toFixed(1)}%`);
        el.style.setProperty('--gy', `${(py * 100).toFixed(1)}%`);
        el.style.setProperty('--sheen-o', '1');
      });
      if (!tilting) setTilting(true);
    },
    [maxTilt, tilting],
  );

  const handleLeave = useCallback(() => {
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    setTilting(false);
    const el = ref.current;
    if (!el) return;
    el.style.setProperty('--rx', '0deg');
    el.style.setProperty('--ry', '0deg');
    el.style.setProperty('--sheen-o', '0');
  }, []);

  return (
    <div
      ref={ref}
      data-tilting={tilting ? 'true' : 'false'}
      onPointerMove={handleMove}
      onPointerLeave={handleLeave}
      className={`tilt-3d-surface ${className}`}
    >
      {children}
      <div
        aria-hidden="true"
        className={`tilt-3d-sheen ${dark ? 'tilt-3d-sheen-dark' : ''}`}
      />
    </div>
  );
};

interface DepthBevelIconProps {
  icon: React.FC<{ className?: string }>;
  tone?: 'forest' | 'gold';
  size?: 'sm' | 'md';
}

export const DepthBevelIcon: React.FC<DepthBevelIconProps> = ({
  icon: Icon,
  tone = 'forest',
  size = 'md',
}) => {
  const sizeClass = size === 'sm' ? 'h-9 w-9 rounded-lg' : 'h-11 w-11 rounded-xl';
  const iconClass = size === 'sm' ? 'w-4 h-4' : 'w-5 h-5';
  const surfaceClass =
    tone === 'gold'
      ? 'depth-bevel-gold text-[#142E22]'
      : 'depth-bevel-green text-[#FAF8F4]';

  return (
    <span className={`inline-flex shrink-0 items-center justify-center ${sizeClass} ${surfaceClass}`}>
      <Icon className={iconClass} />
    </span>
  );
};

const PRESET_VIEWS: Array<{
  id: ShowcasePresetId;
  label: string;
  rx: number;
  ry: number;
  caption: string;
}> = [
  {
    id: 'overview',
    label: 'Overview',
    rx: 6,
    ry: -8,
    caption: 'Interactive 3D campus studio — hover or pick a layer to inspect',
  },
  {
    id: 'attendance',
    label: 'Attendance',
    rx: 8,
    ry: 8,
    caption: 'Opens on today automatically with bulk marking and leave approvals',
  },
  {
    id: 'fees',
    label: 'Fees',
    rx: -5,
    ry: -12,
    caption: 'Combined sibling vouchers, custom discounts, and printable receipts',
  },
  {
    id: 'exams',
    label: 'Exams',
    rx: -6,
    ry: 9,
    caption: 'Class tests, mark-sheet scans, and custom PDF report cards',
  },
  {
    id: 'security',
    label: 'Email OTP',
    rx: 7,
    ry: -11,
    caption: 'Passwordless 6-digit admin verification from verify@edunex.pk',
  },
];

export const HeroCampus3DStage: React.FC = () => {
  const [preset, setPreset] = useState<ShowcasePresetId>('overview');
  const [pointerOffset, setPointerOffset] = useState<{ rx: number; ry: number }>({
    rx: 0,
    ry: 0,
  });
  const [reduceMotion, setReduceMotion] = useState(false);
  const [isFinePointer, setIsFinePointer] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const fine = window.matchMedia('(hover: hover) and (pointer: fine)');
    const sync = () => {
      setReduceMotion(reduced.matches);
      setIsFinePointer(fine.matches);
    };
    sync();
    reduced.addEventListener?.('change', sync);
    fine.addEventListener?.('change', sync);
    return () => {
      reduced.removeEventListener?.('change', sync);
      fine.removeEventListener?.('change', sync);
    };
  }, []);

  const currentPreset = PRESET_VIEWS.find((v) => v.id === preset) || PRESET_VIEWS[0];

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (reduceMotion || !isFinePointer || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const nx = (e.clientX - rect.left) / rect.width - 0.5;
    const ny = (e.clientY - rect.top) / rect.height - 0.5;
    setPointerOffset({
      rx: -ny * 9,
      ry: nx * 11,
    });
  };

  const handlePointerLeave = () => {
    setPointerOffset({ rx: 0, ry: 0 });
  };

  const stageTransform = reduceMotion
    ? 'none'
    : `rotateX(${(currentPreset.rx + pointerOffset.rx).toFixed(2)}deg) rotateY(${(currentPreset.ry + pointerOffset.ry).toFixed(2)}deg)`;

  const layerTransform = (baseZ: number, focused: boolean) => {
    if (reduceMotion) return 'none';
    const z = focused ? baseZ + 32 : baseZ;
    const scale = focused ? 1.055 : 1;
    return `translateZ(${z}px) scale(${scale})`;
  };

  const isAttendanceFocused = preset === 'attendance';
  const isFeesFocused = preset === 'fees';
  const isExamsFocused = preset === 'exams';
  const isSecurityFocused = preset === 'security';

  return (
    <div className="w-full space-y-5">
      {/* 3D Perspective Stage */}
      <div
        ref={containerRef}
        onPointerMove={handlePointerMove}
        onPointerLeave={handlePointerLeave}
        className="stage-3d relative mx-auto w-full max-w-[600px] py-5 sm:py-8 px-1 sm:px-6"
      >
        <div
          className="preserve-3d relative w-full transition-transform duration-500 ease-[cubic-bezier(0.16,1,0.3,1)]"
          style={{ transform: stageTransform }}
        >
          {/* Architectural Slab Backplate (extruded physical depth) */}
          <div
            aria-hidden="true"
            className="hidden sm:block absolute -inset-2 rounded-[26px] bg-gradient-to-br from-[#234E3B] via-[#142E22] to-[#0D2017] opacity-95 border border-[#F0CFA0]/20"
            style={{ transform: reduceMotion ? 'none' : 'translateZ(-30px) translate(10px, 14px)' }}
          />
          <div
            aria-hidden="true"
            className="hidden sm:block absolute -inset-1 rounded-[24px] bg-[#1B4332]/40 border border-white/10"
            style={{ transform: reduceMotion ? 'none' : 'translateZ(-15px) translate(5px, 7px)' }}
          />

          {/* Main Elevated Courtyard Diorama */}
          <div className="relative rounded-[22px] overflow-hidden border border-[#E5DFD3] bg-[#142E22] depth-shadow-stage">
            <div className="aspect-[16/11] w-full relative">
              <img
                src={campusHeroBanner}
                alt="Sunlit school campus courtyard representing an organized EduNex workspace"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover scale-[1.03]"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-[#142E22] via-[#142E22]/30 to-[#142E22]/10" />
            </div>

            {/* Grounded editorial plinth inside the main slab */}
            <div className="p-4 sm:p-5 bg-[#142E22] text-[#FAF8F4] grid grid-cols-3 gap-3 border-t border-white/12">
              <div>
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#F0CFA0]">
                  <CalendarDays className="w-3.5 h-3.5 shrink-0" />
                  <span>Today First</span>
                </div>
                <p className="mt-1 text-[11px] text-slate-200/90 leading-snug">
                  Live daily register ready on open.
                </p>
              </div>
              <div>
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#F0CFA0]">
                  <BarChart3 className="w-3.5 h-3.5 shrink-0" />
                  <span>Ledgers &amp; PDF</span>
                </div>
                <p className="mt-1 text-[11px] text-slate-200/90 leading-snug">
                  Sibling vouchers &amp; custom reports.
                </p>
              </div>
              <div>
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#F0CFA0]">
                  <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                  <span>Isolated Data</span>
                </div>
                <p className="mt-1 text-[11px] text-slate-200/90 leading-snug">
                  Strict role-scoped campus access.
                </p>
              </div>
            </div>
          </div>

          {/* Floating 3D Plane: Today's Attendance Register */}
          <div
            className="hidden sm:block absolute -left-5 top-5 w-[184px] transition-all duration-500 ease-[cubic-bezier(0.16,1,0.3,1)]"
            style={{ transform: layerTransform(46, isAttendanceFocused) }}
          >
            <div
              className={`rounded-2xl border p-3.5 backdrop-blur-md transition-colors duration-300 ${
                isAttendanceFocused
                  ? 'bg-white border-[#1B4332] ring-2 ring-[#1B4332]/20 depth-shadow-float'
                  : 'bg-[#FAF8F4]/95 border-[#E5DFD3] depth-shadow-float'
              } ${reduceMotion ? '' : 'animate-float-slow'}`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-[#1B4332] text-[#FAF8F4]">
                  <CalendarDays className="w-3.5 h-3.5" />
                </span>
                <span className="font-mono text-[10px] font-semibold text-[#1B4332] uppercase tracking-wider">
                  Today
                </span>
              </div>
              <div className="mt-2.5">
                <div className="text-xs font-semibold text-[#1E293B]">Daily Register</div>
                <div className="text-[10px] text-[#526071] mt-0.5">Bulk Present · Absent · Leave</div>
              </div>
              <div className="mt-2.5 grid grid-cols-3 gap-1.5 text-[10px] font-semibold tabular-nums">
                <span className="rounded-md bg-[#E8F1EC] text-[#1B4332] py-1 text-center">P</span>
                <span className="rounded-md bg-[#F7ECE6] text-[#9A3412] py-1 text-center">A</span>
                <span className="rounded-md bg-[#F6EFE1] text-[#854D0E] py-1 text-center">L</span>
              </div>
            </div>
          </div>

          {/* Floating 3D Plane: Admin Email OTP */}
          <div
            className="hidden sm:block absolute -right-4 top-8 w-[188px] transition-all duration-500 ease-[cubic-bezier(0.16,1,0.3,1)]"
            style={{ transform: layerTransform(58, isSecurityFocused) }}
          >
            <div
              className={`rounded-2xl border p-3.5 backdrop-blur-md transition-colors duration-300 ${
                isSecurityFocused
                  ? 'bg-[#142E22] border-[#F0CFA0] ring-2 ring-[#F0CFA0]/35 depth-shadow-float-dark'
                  : 'bg-[#142E22]/96 border-[#F0CFA0]/30 depth-shadow-float-dark'
              } ${reduceMotion ? '' : 'animate-float-mid'}`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-[#F0CFA0] text-[#142E22]">
                  <Mail className="w-3.5 h-3.5" />
                </span>
                <span className="font-mono text-[9px] text-[#F0CFA0] tracking-wide">
                  OTP · 6 Digits
                </span>
              </div>
              <div className="mt-2.5 text-xs font-semibold text-white">Admin Email Login</div>
              <div className="mt-2 grid grid-cols-6 gap-1">
                {['4', '8', '2', '9', '1', '6'].map((d, i) => (
                  <span
                    key={`${d}-${i}`}
                    className="h-6 rounded-md bg-white/10 border border-white/15 flex items-center justify-center font-mono text-[11px] font-semibold text-[#F0CFA0] tabular-nums"
                  >
                    {d}
                  </span>
                ))}
              </div>
              <div className="mt-2 font-mono text-[9px] text-slate-300 truncate">
                from verify@edunex.pk
              </div>
            </div>
          </div>

          {/* Floating 3D Plane: Exams & Branded PDF */}
          <div
            className="hidden sm:block absolute -left-3 -bottom-3 w-[176px] transition-all duration-500 ease-[cubic-bezier(0.16,1,0.3,1)]"
            style={{ transform: layerTransform(42, isExamsFocused) }}
          >
            <div
              className={`rounded-2xl border p-3.5 backdrop-blur-md transition-colors duration-300 ${
                isExamsFocused
                  ? 'bg-white border-[#1B4332] ring-2 ring-[#1B4332]/20 depth-shadow-float'
                  : 'bg-white/95 border-[#E5DFD3] depth-shadow-float'
              } ${reduceMotion ? '' : 'animate-float-alt'}`}
            >
              <div className="flex items-center gap-2">
                <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-[#F3EFE6] text-[#1B4332] border border-[#E5DFD3]">
                  <FileText className="w-3.5 h-3.5" />
                </span>
                <div>
                  <div className="text-[11px] font-semibold text-[#1E293B]">Report Cards</div>
                  <div className="text-[10px] text-[#526071]">Scan &amp; PDF export</div>
                </div>
              </div>
              <div className="mt-2.5 space-y-1.5">
                <div className="h-1.5 rounded-full bg-[#E5DFD3] overflow-hidden">
                  <div className="h-full w-4/5 rounded-full bg-[#1B4332]" />
                </div>
                <div className="h-1.5 rounded-full bg-[#E5DFD3] overflow-hidden">
                  <div className="h-full w-2/3 rounded-full bg-[#2D6A4F]" />
                </div>
              </div>
            </div>
          </div>

          {/* Floating 3D Plane: Family Fee Ledger */}
          <div
            className="hidden sm:block absolute -right-5 -bottom-4 w-[198px] transition-all duration-500 ease-[cubic-bezier(0.16,1,0.3,1)]"
            style={{ transform: layerTransform(70, isFeesFocused) }}
          >
            <div
              className={`rounded-2xl border p-3.5 backdrop-blur-md transition-colors duration-300 ${
                isFeesFocused
                  ? 'bg-white border-[#1B4332] ring-2 ring-[#1B4332]/20 depth-shadow-float'
                  : 'bg-[#FAF8F4]/96 border-[#E5DFD3] depth-shadow-float'
              } ${reduceMotion ? '' : 'animate-float-slow'}`}
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-[#1B4332] text-[#F0CFA0]">
                    <Wallet className="w-3.5 h-3.5" />
                  </span>
                  <span className="text-[11px] font-semibold text-[#1E293B]">Family Ledger</span>
                </div>
                <Receipt className="w-3.5 h-3.5 text-[#526071]" />
              </div>
              <div className="mt-2.5 space-y-1 text-[10px] text-[#334155]">
                <div className="flex items-center gap-1.5">
                  <Check className="w-3 h-3 text-[#1B4332] shrink-0" />
                  <span>Siblings linked by phone</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <Check className="w-3 h-3 text-[#1B4332] shrink-0" />
                  <span>Combined monthly voucher</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Interactive 3D Camera / Layer Switcher */}
      <div className="max-w-[600px] mx-auto space-y-2.5">
        <div
          role="group"
          aria-label="Inspect 3D workspace layers"
          className="flex flex-wrap items-center justify-center gap-1.5 rounded-2xl border border-[#E5DFD3] bg-[#FFFFFF]/90 p-1.5 depth-shadow-card"
        >
          {PRESET_VIEWS.map((view) => {
            const active = view.id === preset;
            return (
              <button
                key={view.id}
                type="button"
                onClick={() => setPreset(view.id)}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition-all min-h-[36px] cursor-pointer ${
                  active
                    ? 'bg-[#1B4332] text-[#FAF8F4] shadow-sm'
                    : 'text-[#526071] hover:text-[#1E293B] hover:bg-[#F3EFE6]'
                }`}
              >
                {view.id === 'overview' && <Layers className="w-3.5 h-3.5" />}
                {view.id === 'security' && <Sparkles className="w-3.5 h-3.5" />}
                <span>{view.label}</span>
              </button>
            );
          })}
        </div>
        <p className="text-center text-xs text-[#526071]">
          {currentPreset.caption}
        </p>
      </div>
    </div>
  );
};
