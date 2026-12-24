import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  BarChart3,
  Bell,
  CalendarDays,
  Check,
  FileText,
  Layers,
  Receipt,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import campusHeroBanner from '../assets/images/campus_hero_banner_1797767946228.jpg';

export type ShowcasePresetId = 'overview' | 'attendance' | 'fees' | 'exams' | 'sync';

interface Tilt3DCardProps {
  children: React.ReactNode;
  className?: string;
  maxTilt?: number;
  dark?: boolean;
}

/**
 * Pointer-driven 3D perspective card with subtle specular sheen.
 * Mutates CSS custom properties directly via ref (zero React re-renders on hover)
 * and safely flattens on touch devices and prefers-reduced-motion.
 */
export const Tilt3DCard: React.FC<Tilt3DCardProps> = ({
  children,
  className = '',
  maxTilt = 5.5,
  dark = false,
}) => {
  const ref = useRef<HTMLDivElement>(null);
  const rafRef = useRef<number | null>(null);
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
        el.dataset.tilting = 'true';
        el.style.setProperty('--rx', `${rx.toFixed(2)}deg`);
        el.style.setProperty('--ry', `${ry.toFixed(2)}deg`);
        el.style.setProperty('--gx', `${(px * 100).toFixed(1)}%`);
        el.style.setProperty('--gy', `${(py * 100).toFixed(1)}%`);
        el.style.setProperty('--sheen-o', '1');
      });
    },
    [maxTilt],
  );

  const handleLeave = useCallback(() => {
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    const el = ref.current;
    if (!el) return;
    el.dataset.tilting = 'false';
    el.style.setProperty('--rx', '0deg');
    el.style.setProperty('--ry', '0deg');
    el.style.setProperty('--sheen-o', '0');
  }, []);

  return (
    <div
      ref={ref}
      data-tilting="false"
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
    rx: 5,
    ry: -7,
    caption: 'Interactive 3D campus workspace — hover or pick a layer to inspect',
  },
  {
    id: 'attendance',
    label: 'Attendance',
    rx: 7,
    ry: 8,
    caption: 'Opens on today automatically with bulk marking and leave approvals',
  },
  {
    id: 'fees',
    label: 'Fees',
    rx: -5,
    ry: -10,
    caption: 'Combined sibling vouchers, custom discounts, and printable receipts',
  },
  {
    id: 'exams',
    label: 'Exams',
    rx: -5,
    ry: 8,
    caption: 'Class tests, mark-sheet scans, and custom PDF report cards',
  },
  {
    id: 'sync',
    label: 'Live Sync',
    rx: 6,
    ry: -9,
    caption: 'Instant alerts and offline-ready sync keep families and staff aligned',
  },
];

const AttendanceLayerCard: React.FC<{ focused?: boolean; animate?: boolean }> = ({
  focused = false,
  animate = false,
}) => (
  <div
    className={`rounded-2xl border p-3.5 backdrop-blur-md transition-colors duration-300 ${
      focused
        ? 'bg-white border-[#1B4332] ring-2 ring-[#1B4332]/20 depth-shadow-float'
        : 'bg-[#FAF8F4]/95 border-[#E5DFD3] depth-shadow-float'
    } ${animate ? 'animate-float-slow' : ''}`}
  >
    <div className="flex items-center justify-between gap-2">
      <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-[#1B4332] text-[#FAF8F4]">
        <CalendarDays className="w-3.5 h-3.5" />
      </span>
      <span className="font-mono text-[10px] font-semibold text-[#1B4332]">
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
);

const SyncLayerCard: React.FC<{ focused?: boolean; animate?: boolean }> = ({
  focused = false,
  animate = false,
}) => (
  <div
    className={`rounded-2xl border p-3.5 backdrop-blur-md transition-colors duration-300 ${
      focused
        ? 'bg-[#142E22] border-[#F0CFA0] ring-2 ring-[#F0CFA0]/35 depth-shadow-float-dark'
        : 'bg-[#142E22]/96 border-[#F0CFA0]/30 depth-shadow-float-dark'
    } ${animate ? 'animate-float-mid' : ''}`}
  >
    <div className="flex items-center justify-between gap-2">
      <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-[#F0CFA0] text-[#142E22]">
        <Bell className="w-3.5 h-3.5" />
      </span>
      <span className="font-mono text-[10px] text-[#F0CFA0]">
        Live sync
      </span>
    </div>
    <div className="mt-2.5 text-xs font-semibold text-white">Push &amp; Offline Ready</div>
    <div className="mt-2 space-y-1.5 text-[10px] text-slate-200">
      <div className="flex items-center gap-1.5">
        <Check className="w-3 h-3 text-[#F0CFA0] shrink-0" />
        <span>Instant parent &amp; staff alerts</span>
      </div>
      <div className="flex items-center gap-1.5">
        <Check className="w-3 h-3 text-[#F0CFA0] shrink-0" />
        <span>Auto-syncs on reconnect</span>
      </div>
    </div>
  </div>
);

const ExamsLayerCard: React.FC<{ focused?: boolean; animate?: boolean }> = ({
  focused = false,
  animate = false,
}) => (
  <div
    className={`rounded-2xl border p-3.5 backdrop-blur-md transition-colors duration-300 ${
      focused
        ? 'bg-white border-[#1B4332] ring-2 ring-[#1B4332]/20 depth-shadow-float'
        : 'bg-white/95 border-[#E5DFD3] depth-shadow-float'
    } ${animate ? 'animate-float-alt' : ''}`}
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
);

const FeesLayerCard: React.FC<{ focused?: boolean; animate?: boolean }> = ({
  focused = false,
  animate = false,
}) => (
  <div
    className={`rounded-2xl border p-3.5 backdrop-blur-md transition-colors duration-300 ${
      focused
        ? 'bg-white border-[#1B4332] ring-2 ring-[#1B4332]/20 depth-shadow-float'
        : 'bg-[#FAF8F4]/96 border-[#E5DFD3] depth-shadow-float'
    } ${animate ? 'animate-float-slow' : ''}`}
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
);

export const HeroCampus3DStage: React.FC = () => {
  const [preset, setPreset] = useState<ShowcasePresetId>('overview');
  const [reduceMotion, setReduceMotion] = useState(false);
  const canPointerTiltRef = useRef(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const pivotRef = useRef<HTMLDivElement>(null);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const fine = window.matchMedia('(hover: hover) and (pointer: fine)');
    const sync = () => {
      setReduceMotion(reduced.matches);
      canPointerTiltRef.current = fine.matches && !reduced.matches;
    };
    sync();
    reduced.addEventListener?.('change', sync);
    fine.addEventListener?.('change', sync);
    return () => {
      reduced.removeEventListener?.('change', sync);
      fine.removeEventListener?.('change', sync);
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const currentPreset = PRESET_VIEWS.find((v) => v.id === preset) || PRESET_VIEWS[0];

  // Keep pivot synced whenever preset or reduced-motion preference changes
  useEffect(() => {
    const el = pivotRef.current;
    if (!el) return;
    el.dataset.pointer = 'false';
    if (reduceMotion) {
      el.style.setProperty('--stage-rx', '0deg');
      el.style.setProperty('--stage-ry', '0deg');
    } else {
      el.style.setProperty('--stage-rx', `${currentPreset.rx}deg`);
      el.style.setProperty('--stage-ry', `${currentPreset.ry}deg`);
    }
  }, [currentPreset.rx, currentPreset.ry, reduceMotion]);

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!canPointerTiltRef.current || !containerRef.current || !pivotRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const nx = (e.clientX - rect.left) / rect.width - 0.5;
      const ny = (e.clientY - rect.top) / rect.height - 0.5;
      const nextRx = currentPreset.rx - ny * 8;
      const nextRy = currentPreset.ry + nx * 10;

      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      rafRef.current = requestAnimationFrame(() => {
        const el = pivotRef.current;
        if (!el) return;
        el.dataset.pointer = 'true';
        el.style.setProperty('--stage-rx', `${nextRx.toFixed(2)}deg`);
        el.style.setProperty('--stage-ry', `${nextRy.toFixed(2)}deg`);
      });
    },
    [currentPreset.rx, currentPreset.ry],
  );

  const handlePointerLeave = useCallback(() => {
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    const el = pivotRef.current;
    if (!el) return;
    el.dataset.pointer = 'false';
    el.style.setProperty('--stage-rx', reduceMotion ? '0deg' : `${currentPreset.rx}deg`);
    el.style.setProperty('--stage-ry', reduceMotion ? '0deg' : `${currentPreset.ry}deg`);
  }, [currentPreset.rx, currentPreset.ry, reduceMotion]);

  const layerTransform = (baseZ: number, focused: boolean) => {
    if (reduceMotion) return 'none';
    const z = focused ? baseZ + 30 : baseZ;
    const scale = focused ? 1.06 : 1;
    return `translateZ(${z}px) scale(${scale})`;
  };

  return (
    <div className="w-full space-y-5">
      {/* 3D Perspective Stage */}
      <div
        ref={containerRef}
        onPointerMove={handlePointerMove}
        onPointerLeave={handlePointerLeave}
        className="stage-3d relative mx-auto w-full max-w-[630px] pt-3 pb-4 sm:pt-7 sm:pb-16 px-1 sm:px-10"
      >
        <div
          ref={pivotRef}
          data-pointer="false"
          className="preserve-3d hero-stage-3d-pivot relative w-full"
        >
          {/* Architectural Slab Backplates (physical extruded thickness) */}
          <div
            aria-hidden="true"
            className="hidden sm:block absolute -inset-2 rounded-[26px] bg-gradient-to-br from-[#234E3B] via-[#142E22] to-[#0D2017] opacity-95 border border-[#F0CFA0]/20"
            style={{ transform: reduceMotion ? 'none' : 'translateZ(-32px) translate(10px, 14px)' }}
          />
          <div
            aria-hidden="true"
            className="hidden sm:block absolute -inset-1 rounded-[24px] bg-[#1B4332]/40 border border-white/10"
            style={{ transform: reduceMotion ? 'none' : 'translateZ(-16px) translate(5px, 7px)' }}
          />

          {/* Main Elevated Courtyard Diorama */}
          <div className="relative rounded-[22px] overflow-hidden border border-[#E5DFD3] bg-[#142E22] depth-shadow-stage">
            <div className="aspect-[16/10.5] w-full relative">
              <img
                src={campusHeroBanner}
                alt="Sunlit school campus courtyard representing an organized EduNex workspace"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover scale-[1.03]"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-[#142E22] via-[#142E22]/22 to-[#142E22]/8" />
            </div>

            {/* Clean centered architectural caption strip — never obscured by corner floating planes */}
            <div className="px-4 py-3.5 sm:px-6 sm:py-4 bg-[#142E22] text-[#FAF8F4] border-t border-white/12 flex flex-wrap items-center justify-center gap-x-5 gap-y-1.5 text-[11px] font-medium">
              <span className="inline-flex items-center gap-1.5 text-white font-semibold">
                <img
                  src="/edunex-logo.png"
                  alt="EduNex"
                  referrerPolicy="no-referrer"
                  className="w-4 h-4 rounded object-cover shrink-0"
                />
                <span>EduNex</span>
              </span>
              <span className="inline-flex items-center gap-1.5 text-[#F0CFA0]">
                <CalendarDays className="w-3.5 h-3.5 shrink-0" />
                <span>Today first</span>
              </span>
              <span className="inline-flex items-center gap-1.5 text-slate-200">
                <BarChart3 className="w-3.5 h-3.5 shrink-0 text-[#F0CFA0]" />
                <span>Ledgers &amp; PDF</span>
              </span>
              <span className="inline-flex items-center gap-1.5 text-slate-200">
                <ShieldCheck className="w-3.5 h-3.5 shrink-0 text-[#F0CFA0]" />
                <span>Isolated workspaces</span>
              </span>
            </div>
          </div>

          {/* Desktop Floating 3D Outer Corner Planes — clear of center photograph & plinth */}
          <div
            className="hidden sm:block absolute -left-8 top-3 w-[184px] transition-transform duration-500 ease-[cubic-bezier(0.16,1,0.3,1)]"
            style={{ transform: layerTransform(44, preset === 'attendance') }}
          >
            <AttendanceLayerCard focused={preset === 'attendance'} animate={!reduceMotion} />
          </div>

          <div
            className="hidden sm:block absolute -right-8 top-4 w-[192px] transition-transform duration-500 ease-[cubic-bezier(0.16,1,0.3,1)]"
            style={{ transform: layerTransform(56, preset === 'sync') }}
          >
            <SyncLayerCard focused={preset === 'sync'} animate={!reduceMotion} />
          </div>

          <div
            className="hidden sm:block absolute -left-7 -bottom-11 w-[178px] transition-transform duration-500 ease-[cubic-bezier(0.16,1,0.3,1)]"
            style={{ transform: layerTransform(40, preset === 'exams') }}
          >
            <ExamsLayerCard focused={preset === 'exams'} animate={!reduceMotion} />
          </div>

          <div
            className="hidden sm:block absolute -right-8 -bottom-11 w-[198px] transition-transform duration-500 ease-[cubic-bezier(0.16,1,0.3,1)]"
            style={{ transform: layerTransform(66, preset === 'fees') }}
          >
            <FeesLayerCard focused={preset === 'fees'} animate={!reduceMotion} />
          </div>
        </div>
      </div>

      {/* Mobile Interactive Layer Preview (keeps presets tangible on 390px viewports) */}
      <div className="sm:hidden max-w-[360px] mx-auto" key={preset}>
        <div className="animate-card-swap">
          {preset === 'attendance' && <AttendanceLayerCard focused />}
          {preset === 'fees' && <FeesLayerCard focused />}
          {preset === 'exams' && <ExamsLayerCard focused />}
          {preset === 'sync' && <SyncLayerCard focused />}
          {preset === 'overview' && (
            <div className="grid grid-cols-2 gap-2.5">
              <AttendanceLayerCard />
              <FeesLayerCard />
            </div>
          )}
        </div>
      </div>

      {/* Interactive 3D Camera / Layer Switcher */}
      <div className="max-w-[600px] mx-auto space-y-2.5">
        <div
          role="group"
          aria-label="Inspect 3D workspace layers"
          className="flex flex-wrap items-center justify-center gap-1.5 rounded-2xl border border-[#E5DFD3] bg-[#FFFFFF]/90 backdrop-blur-md p-1.5 depth-shadow-card"
        >
          {PRESET_VIEWS.map((view) => {
            const active = view.id === preset;
            return (
              <button
                key={view.id}
                type="button"
                aria-pressed={active}
                onClick={() => setPreset(view.id)}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition-all min-h-[40px] cursor-pointer ${
                  active
                    ? 'bg-[#1B4332] text-[#FAF8F4] shadow-sm'
                    : 'text-[#526071] hover:text-[#1E293B] hover:bg-[#F3EFE6]'
                }`}
              >
                {view.id === 'overview' && <Layers className="w-3.5 h-3.5" />}
                {view.id === 'sync' && <Bell className="w-3.5 h-3.5" />}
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
