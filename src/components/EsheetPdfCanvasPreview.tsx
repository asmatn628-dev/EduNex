import React, { useEffect, useRef, useState } from 'react';
import pdfWorkerSrc from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { EsheetSubject, EsheetWatermarkMode } from '../utils/esheet';
import { ESHEET_META } from '../utils/esheet';

export type EsheetPreviewSourceMode = 'branded' | 'original';

export interface EsheetPreviewBranding {
  instituteName: string;
  seriesSubtitle: string;
  showPhone: boolean;
  phone1: string;
  phone2: string;
  showLogo: boolean;
  watermarkMode: EsheetWatermarkMode;
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  logoDataUrl: string | null;
}

interface EsheetPdfCanvasPreviewProps {
  subject: EsheetSubject;
  pageNumber: number;
  sourceMode: EsheetPreviewSourceMode;
  branding: EsheetPreviewBranding;
  isOnline: boolean;
  onTotalPages?: (totalPages: number) => void;
  onBusyChange?: (busy: boolean) => void;
}

interface PdfLoadingTask {
  promise: Promise<PdfDocumentProxy>;
  destroy?: () => Promise<void> | void;
}

interface PdfJsModule {
  GlobalWorkerOptions: { workerSrc: string };
  getDocument: (src: { data: Uint8Array; useWorkerFetch?: boolean }) => PdfLoadingTask;
}

interface PdfViewport {
  width: number;
  height: number;
}

interface PdfPageProxy {
  getViewport: (opts: { scale: number }) => PdfViewport;
  render: (opts: {
    canvasContext: CanvasRenderingContext2D;
    viewport: PdfViewport;
  }) => { promise: Promise<void>; cancel: () => void };
  cleanup?: () => void;
}

interface PdfDocumentProxy {
  numPages: number;
  getPage: (pageNumber: number) => Promise<PdfPageProxy>;
  destroy?: () => Promise<void> | void;
}

interface LoadedPdfHandle {
  doc: PdfDocumentProxy;
  task: PdfLoadingTask;
}

function safeDestroyPdfHandle(handle: LoadedPdfHandle | null | undefined) {
  if (!handle) return;
  try {
    if (typeof handle.doc?.destroy === 'function') {
      void Promise.resolve(handle.doc.destroy()).catch(() => {});
    } else if (typeof handle.task?.destroy === 'function') {
      void Promise.resolve(handle.task.destroy()).catch(() => {});
    }
  } catch {
    // ignore cleanup errors across pdfjs versions
  }
}

let pdfJsPromise: Promise<PdfJsModule> | null = null;
const originalPdfCache = new Map<EsheetSubject, Promise<Uint8Array>>();

function getOriginalPdfUrl(subject: EsheetSubject): string {
  return `/ESheet/${ESHEET_META[subject].filename}`;
}

async function getPdfJs(): Promise<PdfJsModule> {
  if (!pdfJsPromise) {
    pdfJsPromise = import('pdfjs-dist/build/pdf.mjs').then((mod) => {
      const pdfjs = mod as unknown as PdfJsModule;
      pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerSrc;
      return pdfjs;
    });
  }
  return pdfJsPromise;
}

async function loadOriginalPdfBytes(subject: EsheetSubject): Promise<Uint8Array> {
  let cached = originalPdfCache.get(subject);
  if (!cached) {
    cached = fetch(getOriginalPdfUrl(subject)).then(async (res) => {
      if (!res.ok) {
        throw new Error(`Could not load original ${subject} E-Sheet PDF.`);
      }
      return new Uint8Array(await res.arrayBuffer());
    });
    originalPdfCache.set(subject, cached);
  }
  try {
    const bytes = await cached;
    return bytes.slice();
  } catch (err) {
    originalPdfCache.delete(subject);
    throw err;
  }
}

export const EsheetPdfCanvasPreview: React.FC<EsheetPdfCanvasPreviewProps> = ({
  subject,
  pageNumber,
  sourceMode,
  branding,
  isOnline,
  onTotalPages,
  onBusyChange,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pdfDocRef = useRef<LoadedPdfHandle | null>(null);
  const activeSubjectRef = useRef<EsheetSubject>(subject);

  const [containerWidth, setContainerWidth] = useState<number>(540);
  const [pdfVersion, setPdfVersion] = useState<number>(0);
  const [hasRenderedFrame, setHasRenderedFrame] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [fallbackNotice, setFallbackNotice] = useState<string | null>(null);

  const brandingSignature = JSON.stringify([
    subject,
    branding.instituteName,
    branding.seriesSubtitle,
    branding.showPhone,
    branding.phone1,
    branding.phone2,
    branding.showLogo,
    branding.watermarkMode,
    branding.primaryColor,
    branding.secondaryColor,
    branding.accentColor,
    branding.logoDataUrl,
  ]);

  // Keep parent informed when busy state changes
  const setBusy = (next: boolean) => {
    onBusyChange?.(next);
  };

  // Track responsive container width for razor-sharp HiDPI PDF rasterization
  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      const next = Math.round(el.clientWidth);
      if (next > 120) {
        setContainerWidth((prev) => (Math.abs(prev - next) >= 12 ? next : prev));
      }
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Load PDF document (instant original master first if subject changed, then live branded PDF)
  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const subjectChanged = activeSubjectRef.current !== subject;
    activeSubjectRef.current = subject;

    async function loadPdfDocument() {
      setLoadError(null);
      setFallbackNotice(null);
      setBusy(true);

      const openPdfBytes = async (bytes: Uint8Array) => {
        const pdfjs = await getPdfJs();
        const task = pdfjs.getDocument({ data: bytes.slice() });
        const doc = await task.promise;
        if (cancelled) {
          safeDestroyPdfHandle({ doc, task });
          return;
        }
        const prevHandle = pdfDocRef.current;
        pdfDocRef.current = { doc, task };
        onTotalPages?.(doc.numPages);
        setPdfVersion((v) => v + 1);
        safeDestroyPdfHandle(prevHandle);
      };

      // Always render original master immediately on initial load / subject change / original mode
      if (sourceMode === 'original' || !isOnline || subjectChanged || !pdfDocRef.current) {
        try {
          const origBytes = await loadOriginalPdfBytes(subject);
          if (!cancelled) {
            await openPdfBytes(origBytes);
          }
        } catch (err) {
          if (!cancelled && sourceMode === 'original') {
            setLoadError(err instanceof Error ? err.message : 'Unable to load original E-Sheet.');
            setBusy(false);
            return;
          }
        }
      }

      if (sourceMode === 'original') {
        if (!cancelled) setBusy(false);
        return;
      }

      if (!isOnline) {
        if (!cancelled) {
          setFallbackNotice('Offline — showing original EduNex E-Sheet.');
          setBusy(false);
        }
        return;
      }

      // Fetch live customized PDF with user branding
      try {
        const response = await fetch(`/api/esheet/public/${subject}/preview`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            instituteName: branding.instituteName,
            seriesSubtitle: branding.seriesSubtitle,
            phone1: branding.phone1,
            phone2: branding.phone2,
            showPhone: branding.showPhone,
            showLogo: branding.showLogo && Boolean(branding.logoDataUrl),
            watermarkMode: branding.watermarkMode,
            primaryColor: branding.primaryColor,
            secondaryColor: branding.secondaryColor,
            accentColor: branding.accentColor,
            logoDataUrl: branding.logoDataUrl || undefined,
          }),
        });
        if (!response.ok) {
          const errPayload = (await response.json().catch(() => null)) as { error?: string } | null;
          throw new Error(errPayload?.error || 'Live preview unavailable.');
        }
        const buf = new Uint8Array(await response.arrayBuffer());
        if (!cancelled) {
          await openPdfBytes(buf);
          setFallbackNotice(null);
        }
      } catch (err) {
        if (cancelled || (err instanceof DOMException && err.name === 'AbortError')) {
          return;
        }
        if (!cancelled) {
          setFallbackNotice('Showing original EduNex E-Sheet.');
        }
      } finally {
        if (!cancelled) setBusy(false);
      }
    }

    const delayMs = sourceMode === 'branded' && pdfDocRef.current && !subjectChanged ? 320 : 0;
    const timer = window.setTimeout(() => {
      void loadPdfDocument();
    }, delayMs);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [sourceMode, subject, isOnline, brandingSignature]);

  // Destroy loaded PDF document cleanly on unmount
  useEffect(() => {
    return () => {
      safeDestroyPdfHandle(pdfDocRef.current);
      pdfDocRef.current = null;
    };
  }, []);

  // Render the selected page onto an offscreen canvas, then swap cleanly onto visible canvas
  useEffect(() => {
    const doc = pdfDocRef.current?.doc;
    const targetCanvas = canvasRef.current;
    if (!doc || !targetCanvas || pdfVersion === 0) return;

    let cancelled = false;
    let activeRenderTask: { cancel: () => void } | null = null;

    async function renderPage() {
      if (!doc || !targetCanvas) return;
      const clampedPage = Math.max(1, Math.min(doc.numPages, pageNumber));
      try {
        const page = await doc.getPage(clampedPage);
        if (cancelled) return;

        const baseViewport = page.getViewport({ scale: 1 });
        const dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;
        const targetPixelWidth = Math.max(480, Math.round(containerWidth * dpr));
        const renderScale = targetPixelWidth / baseViewport.width;
        const viewport = page.getViewport({ scale: renderScale });

        const offscreen = document.createElement('canvas');
        offscreen.width = Math.max(1, Math.round(viewport.width));
        offscreen.height = Math.max(1, Math.round(viewport.height));
        const offCtx = offscreen.getContext('2d', { alpha: false });
        if (!offCtx) return;

        offCtx.fillStyle = '#FFFFFF';
        offCtx.fillRect(0, 0, offscreen.width, offscreen.height);

        const task = page.render({ canvasContext: offCtx, viewport });
        activeRenderTask = task;
        await task.promise;
        activeRenderTask = null;
        page.cleanup?.();

        if (cancelled) return;

        targetCanvas.width = offscreen.width;
        targetCanvas.height = offscreen.height;
        const outCtx = targetCanvas.getContext('2d', { alpha: false });
        if (outCtx) {
          outCtx.drawImage(offscreen, 0, 0);
          setHasRenderedFrame(true);
        }
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : String(err);
        if (!/cancel/i.test(msg)) {
          setLoadError('Unable to render this E-Sheet page.');
        }
      }
    }

    void renderPage();

    return () => {
      cancelled = true;
      try {
        activeRenderTask?.cancel();
      } catch {
        // ignore cancel errors
      }
    };
  }, [pdfVersion, pageNumber, containerWidth]);

  return (
    <div ref={containerRef} className="w-full max-w-[540px] mx-auto">
      <article
        aria-label={`${ESHEET_META[subject].title} page ${pageNumber} ${sourceMode} preview`}
        className="relative bg-white aspect-[210/297] w-full rounded-[4px] shadow-[0_18px_40px_-18px_rgba(30,41,59,0.28),0_2px_6px_rgba(30,41,59,0.08)] print:shadow-none overflow-hidden"
      >
        <canvas
          ref={canvasRef}
          className={`block w-full h-full object-contain transition-opacity duration-150 ${
            hasRenderedFrame ? 'opacity-100' : 'opacity-0'
          }`}
        />

        {!hasRenderedFrame && !loadError && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-white text-[#526071] px-6 text-center">
            <div className="w-7 h-7 rounded-full border-2 border-[#1B4332]/25 border-t-[#1B4332] animate-spin" />
            <p className="text-xs font-medium">Loading {ESHEET_META[subject].title} page {pageNumber}...</p>
          </div>
        )}

        {loadError && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-white text-[#526071] px-6 text-center">
            <p className="text-xs font-semibold text-red-700">{loadError}</p>
          </div>
        )}

        {fallbackNotice && hasRenderedFrame && (
          <div className="no-print absolute bottom-2.5 left-1/2 -translate-x-1/2 rounded-md bg-[#1E293B]/85 px-2.5 py-1 text-[10px] font-medium text-white whitespace-nowrap">
            {fallbackNotice}
          </div>
        )}
      </article>
    </div>
  );
};
