import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  FlipHorizontal2,
  Maximize2,
  Minimize2,
  RotateCcw,
  RotateCw,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  DEFAULT_LOGO_CROP_STATE,
  type LogoBackgroundMode,
  type LogoCropShape,
  type LogoCropState,
  canvasToPngBlob,
  clampLogoCropOffset,
  computeLogoDrawRect,
  renderCroppedLogoCanvas,
} from '../utils/logoCrop';
import { useAnimatedPresence, useBodyScrollLock } from '../hooks/useAnimatedPresence';
import { useSystemBack } from '../hooks/useSystemBack';

const FRAME_SIZE = 264;

export interface LogoCropResult {
  blob: Blob;
  dataUrl: string;
  file: File;
  shape: LogoCropShape;
}

interface LogoCropModalProps {
  isOpen: boolean;
  sourceUrl: string | null;
  fileName?: string;
  instituteName?: string;
  title?: string;
  confirmLabel?: string;
  onCancel: () => void;
  onApply: (result: LogoCropResult) => void | Promise<void>;
}

const SHAPE_OPTIONS: ReadonlyArray<{ id: LogoCropShape; label: string }> = [
  { id: 'rounded', label: 'Rounded Crest' },
  { id: 'circle', label: 'Circle Seal' },
  { id: 'square', label: 'Square' },
];

const BG_OPTIONS: ReadonlyArray<{ id: LogoBackgroundMode; label: string }> = [
  { id: 'transparent', label: 'Transparent' },
  { id: 'white', label: 'White Fill' },
];

export const LogoCropModal: React.FC<LogoCropModalProps> = ({
  isOpen,
  sourceUrl,
  fileName = 'institute-logo.png',
  instituteName = 'Your Campus',
  title = 'Crop & Adjust Institute Logo',
  confirmLabel = 'Apply & Save Logo',
  onCancel,
  onApply,
}) => {
  const { mounted, backdropClass, panelClass } = useAnimatedPresence(isOpen);
  useBodyScrollLock(isOpen);
  useSystemBack(isOpen, onCancel, 78);

  const [state, setState] = useState<LogoCropState>({ ...DEFAULT_LOGO_CROP_STATE });
  const [imageEl, setImageEl] = useState<HTMLImageElement | null>(null);
  const [imageReady, setImageReady] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [previewDataUrl, setPreviewDataUrl] = useState<string | null>(null);

  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originOffsetX: number;
    originOffsetY: number;
  } | null>(null);
  const stageCanvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setState({ ...DEFAULT_LOGO_CROP_STATE });
    setLoadError(null);
    setImageReady(false);
    setPreviewDataUrl(null);
  }, [isOpen, sourceUrl]);

  useEffect(() => {
    if (!isOpen || !sourceUrl) {
      setImageEl(null);
      return;
    }
    let cancelled = false;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (cancelled) return;
      setImageEl(img);
      setImageReady(true);
      setLoadError(null);
    };
    img.onerror = () => {
      if (cancelled) return;
      setImageEl(null);
      setImageReady(false);
      setLoadError('Could not read the selected image. Try a standard PNG, JPG, or WebP file.');
    };
    img.src = sourceUrl;
    return () => {
      cancelled = true;
    };
  }, [isOpen, sourceUrl]);

  const drawRect = useMemo(() => {
    if (!imageEl || !imageReady) return null;
    return computeLogoDrawRect({
      naturalW: imageEl.naturalWidth || imageEl.width || FRAME_SIZE,
      naturalH: imageEl.naturalHeight || imageEl.height || FRAME_SIZE,
      frameSize: FRAME_SIZE,
      state,
    });
  }, [imageEl, imageReady, state]);

  // Paint crisp live crop stage + update compact header badge previews
  useEffect(() => {
    if (!mounted || !imageEl || !imageReady || !stageCanvasRef.current || !drawRect) return;
    const canvas = stageCanvasRef.current;
    const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1;
    canvas.width = FRAME_SIZE * dpr;
    canvas.height = FRAME_SIZE * dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, FRAME_SIZE, FRAME_SIZE);

    if (state.background === 'white') {
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, FRAME_SIZE, FRAME_SIZE);
    }

    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.translate(drawRect.centerX, drawRect.centerY);
    ctx.rotate(drawRect.rotationRad);
    if (drawRect.flipX) ctx.scale(-1, 1);
    ctx.drawImage(imageEl, -drawRect.drawW / 2, -drawRect.drawH / 2, drawRect.drawW, drawRect.drawH);
    ctx.restore();

    try {
      const mini = renderCroppedLogoCanvas({
        image: imageEl,
        state,
        outputSize: 128,
        previewFrameSize: FRAME_SIZE,
      });
      setPreviewDataUrl(mini.dataUrl);
    } catch {
      // Ignore transient canvas preview failures
    }
  }, [mounted, imageEl, imageReady, state, drawRect]);

  if (!mounted || !sourceUrl) return null;

  const updateWithClamp = (patch: Partial<LogoCropState>) => {
    setState((prev) => {
      const next: LogoCropState = { ...prev, ...patch };
      if (!imageEl) return next;
      const clamped = clampLogoCropOffset({
        naturalW: imageEl.naturalWidth || imageEl.width || FRAME_SIZE,
        naturalH: imageEl.naturalHeight || imageEl.height || FRAME_SIZE,
        frameSize: FRAME_SIZE,
        zoom: next.zoom,
        rotation: next.rotation,
        fitMode: next.fitMode,
        offsetX: next.offsetX,
        offsetY: next.offsetY,
      });
      return { ...next, ...clamped };
    });
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!imageReady) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originOffsetX: state.offsetX,
      originOffsetY: state.offsetY,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    updateWithClamp({
      offsetX: drag.originOffsetX + dx,
      offsetY: drag.originOffsetY + dy,
    });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId === e.pointerId) {
      dragRef.current = null;
      setDragging(false);
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!imageReady) return;
    e.preventDefault();
    const delta = e.deltaY > 0 ? -0.1 : 0.1;
    updateWithClamp({ zoom: Math.max(1, Math.min(4, Number((state.zoom + delta).toFixed(2)))) });
  };

  const handleApply = async () => {
    if (!imageEl || !imageReady || applying) return;
    setApplying(true);
    setLoadError(null);
    try {
      const { canvas, dataUrl } = renderCroppedLogoCanvas({
        image: imageEl,
        state,
        outputSize: 512,
        previewFrameSize: FRAME_SIZE,
      });
      const blob = await canvasToPngBlob(canvas);
      const baseName = fileName.replace(/\.[^/.]+$/, '').replace(/[^a-zA-Z0-9_-]+/g, '_') || 'institute_logo';
      const file = new File([blob], `${baseName}.png`, { type: 'image/png' });
      await onApply({ blob, dataUrl, file, shape: state.shape });
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to crop logo image.');
    } finally {
      setApplying(false);
    }
  };

  const maskRadiusClass =
    state.shape === 'circle'
      ? 'rounded-full'
      : state.shape === 'rounded'
        ? 'rounded-[36px]'
        : 'rounded-none';

  const previewRadiusClass =
    state.shape === 'circle'
      ? 'rounded-full'
      : state.shape === 'rounded'
        ? 'rounded-lg'
        : 'rounded-none';

  return createPortal(
    <div
      className={`fixed inset-0 z-[80] bg-slate-950/60 backdrop-blur-sm flex items-start sm:items-center justify-center p-3 sm:p-5 overflow-y-auto no-print ${backdropClass}`}
      onClick={onCancel}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        className={`w-full max-w-3xl rounded-2xl border border-[#E5DFD3] bg-[#FAF8F4] shadow-2xl overflow-hidden my-auto ${panelClass}`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-5 py-4 bg-white border-b border-[#E5DFD3]">
          <div className="min-w-0">
            <h2 className="font-display text-base sm:text-lg font-semibold text-[#1E293B] truncate">
              {title}
            </h2>
            <p className="text-xs text-[#526071] mt-0.5">
              Drag to reposition · Scroll or slide to zoom · Crisp 512px PNG saved for PDFs &amp; header
            </p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close logo cropper"
            className="p-2 rounded-xl text-[#526071] hover:bg-[#F3EFE6] hover:text-[#1E293B] transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12">
          {/* Interactive Stage */}
          <div className="md:col-span-7 p-5 flex flex-col items-center justify-center bg-[#F3EFE6]/65 border-b md:border-b-0 md:border-r border-[#E5DFD3] gap-3">
            <div
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              onWheel={handleWheel}
              className={`relative select-none touch-none overflow-hidden border border-[#CBD5E1] shadow-inner ${maskRadiusClass} ${
                dragging ? 'cursor-grabbing' : 'cursor-grab'
              }`}
              style={{
                width: FRAME_SIZE,
                height: FRAME_SIZE,
                backgroundColor: state.background === 'white' ? '#FFFFFF' : undefined,
                backgroundImage:
                  state.background === 'transparent'
                    ? 'linear-gradient(45deg, #e2e8f0 25%, transparent 25%), linear-gradient(-45deg, #e2e8f0 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #e2e8f0 75%), linear-gradient(-45deg, transparent 75%, #e2e8f0 75%)'
                    : undefined,
                backgroundSize: '20px 20px',
                backgroundPosition: '0 0, 0 10px, 10px -10px, -10px 0px',
              }}
            >
              <canvas
                ref={stageCanvasRef}
                style={{ width: FRAME_SIZE, height: FRAME_SIZE }}
                className="block pointer-events-none"
              />
              {/* Subtle crop guide lines */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 opacity-35"
                style={{
                  backgroundImage:
                    'linear-gradient(to right, transparent 33.2%, rgba(15,23,42,0.45) 33.3%, transparent 33.6%, transparent 66.4%, rgba(15,23,42,0.45) 66.6%, transparent 66.9%), linear-gradient(to bottom, transparent 33.2%, rgba(15,23,42,0.45) 33.3%, transparent 33.6%, transparent 66.4%, rgba(15,23,42,0.45) 66.6%, transparent 66.9%)',
                }}
              />
              {!imageReady && !loadError && (
                <div className="absolute inset-0 flex items-center justify-center bg-white/75 text-xs font-medium text-[#526071]">
                  Loading image...
                </div>
              )}
            </div>

            {loadError && (
              <div className="w-full max-w-[300px] rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800 text-center">
                {loadError}
              </div>
            )}

            {/* Quick transform toolbar */}
            <div className="flex flex-wrap items-center justify-center gap-1.5">
              <button
                type="button"
                onClick={() => updateWithClamp({ rotation: state.rotation - 90 })}
                title="Rotate left 90°"
                className="inline-flex items-center gap-1 rounded-lg border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-2.5 py-1.5 text-xs font-medium text-[#1E293B] transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Left</span>
              </button>
              <button
                type="button"
                onClick={() => updateWithClamp({ rotation: state.rotation + 90 })}
                title="Rotate right 90°"
                className="inline-flex items-center gap-1 rounded-lg border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-2.5 py-1.5 text-xs font-medium text-[#1E293B] transition-colors"
              >
                <RotateCw className="w-3.5 h-3.5" />
                <span>Right</span>
              </button>
              <button
                type="button"
                onClick={() => updateWithClamp({ flipX: !state.flipX })}
                title="Flip horizontally"
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  state.flipX
                    ? 'border-[#1B4332] bg-[#1B4332] text-[#FAF8F4]'
                    : 'border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] text-[#1E293B]'
                }`}
              >
                <FlipHorizontal2 className="w-3.5 h-3.5" />
                <span>Flip</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  updateWithClamp({
                    fitMode: state.fitMode === 'cover' ? 'contain' : 'cover',
                    offsetX: 0,
                    offsetY: 0,
                    zoom: 1,
                  })
                }
                title="Toggle fill vs fit entire logo"
                className="inline-flex items-center gap-1 rounded-lg border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-2.5 py-1.5 text-xs font-medium text-[#1E293B] transition-colors"
              >
                {state.fitMode === 'cover' ? (
                  <>
                    <Minimize2 className="w-3.5 h-3.5" />
                    <span>Fit Full</span>
                  </>
                ) : (
                  <>
                    <Maximize2 className="w-3.5 h-3.5" />
                    <span>Fill Crop</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Right Controls & Header Previews */}
          <div className="md:col-span-5 p-5 space-y-4">
            {/* Zoom */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[#1E293B]">Zoom</span>
                <span className="font-mono tabular-nums text-[#526071]">
                  {Math.round(state.zoom * 100)}%
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    updateWithClamp({ zoom: Math.max(1, Number((state.zoom - 0.15).toFixed(2))) })
                  }
                  aria-label="Zoom out"
                  className="p-1.5 rounded-lg border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] text-[#1E293B]"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <input
                  type="range"
                  min={1}
                  max={4}
                  step={0.02}
                  value={state.zoom}
                  onChange={(e) => updateWithClamp({ zoom: Number(e.target.value) })}
                  className="flex-1 accent-[#1B4332]"
                />
                <button
                  type="button"
                  onClick={() =>
                    updateWithClamp({ zoom: Math.min(4, Number((state.zoom + 0.15).toFixed(2))) })
                  }
                  aria-label="Zoom in"
                  className="p-1.5 rounded-lg border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] text-[#1E293B]"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Crop Shape */}
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-[#1E293B]">Badge Shape</label>
              <div className="grid grid-cols-3 gap-1.5">
                {SHAPE_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setState((prev) => ({ ...prev, shape: opt.id }))}
                    className={`rounded-lg border px-2 py-2 text-[11px] font-semibold whitespace-nowrap transition-colors ${
                      state.shape === opt.id
                        ? 'border-[#1B4332] bg-[#1B4332] text-[#FAF8F4]'
                        : 'border-[#E5DFD3] bg-white text-[#1E293B] hover:bg-[#F3EFE6]'
                    }`}
                  >
                    {opt.label.split(' ')[0]}
                  </button>
                ))}
              </div>
            </div>

            {/* Background Fill */}
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-[#1E293B]">Canvas Background</label>
              <div className="grid grid-cols-2 gap-1.5">
                {BG_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setState((prev) => ({ ...prev, background: opt.id }))}
                    className={`rounded-lg border px-2.5 py-2 text-[11px] font-semibold whitespace-nowrap transition-colors ${
                      state.background === opt.id
                        ? 'border-[#1B4332] bg-[#1B4332] text-[#FAF8F4]'
                        : 'border-[#E5DFD3] bg-white text-[#1E293B] hover:bg-[#F3EFE6]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Live PDF Header Previews */}
            <div className="space-y-2 pt-1">
              <div className="text-xs font-semibold text-[#1E293B]">PDF Header Preview</div>
              <div className="rounded-lg border border-[#CBD5E1] bg-white px-3 py-2.5 flex items-center gap-2.5">
                {previewDataUrl ? (
                  <img
                    src={previewDataUrl}
                    alt="Simple PDF preview"
                    className={`w-8 h-8 object-contain border border-[#E2E8F0] bg-white shrink-0 ${previewRadiusClass}`}
                  />
                ) : (
                  <div className={`w-8 h-8 bg-[#F1F5F9] shrink-0 ${previewRadiusClass}`} />
                )}
                <div className="min-w-0">
                  <div className="text-[11px] font-bold text-[#0F172A] truncate">
                    {instituteName}
                  </div>
                  <div className="text-[9.5px] text-[#526071] truncate">
                    Simple PDF · Print-Friendly Header
                  </div>
                </div>
              </div>

              <div className="rounded-lg bg-[#1B4332] px-3 py-2.5 flex items-center gap-2.5 text-[#FAF8F4]">
                {previewDataUrl ? (
                  <img
                    src={previewDataUrl}
                    alt="Pro PDF preview"
                    className={`w-8 h-8 object-contain bg-white p-0.5 shrink-0 ${previewRadiusClass}`}
                  />
                ) : (
                  <div className={`w-8 h-8 bg-white/90 shrink-0 ${previewRadiusClass}`} />
                )}
                <div className="min-w-0">
                  <div className="text-[11px] font-bold truncate">{instituteName}</div>
                  <div className="text-[9.5px] text-[#FAF8F4]/80 truncate">
                    Pro PDF · Colored Banner Header
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 bg-white border-t border-[#E5DFD3]">
          <button
            type="button"
            onClick={() => setState({ ...DEFAULT_LOGO_CROP_STATE })}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-3 py-2 text-xs font-semibold text-[#526071] transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onCancel}
              className="rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-4 py-2 text-xs font-semibold text-[#1E293B] transition-colors"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!imageReady || applying}
              onClick={handleApply}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] disabled:opacity-50 px-4 py-2 text-xs font-semibold text-[#FAF8F4] transition-colors whitespace-nowrap"
            >
              <Check className="w-3.5 h-3.5" />
              <span>{applying ? 'Saving...' : confirmLabel}</span>
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};
