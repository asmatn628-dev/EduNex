export type LogoCropShape = 'rounded' | 'circle' | 'square';
export type LogoBackgroundMode = 'transparent' | 'white';

export interface LogoCropState {
  zoom: number;
  offsetX: number;
  offsetY: number;
  rotation: number;
  flipX: boolean;
  shape: LogoCropShape;
  background: LogoBackgroundMode;
  fitMode: 'cover' | 'contain';
}

export interface LogoDrawRect {
  drawW: number;
  drawH: number;
  centerX: number;
  centerY: number;
  rotationRad: number;
  flipX: boolean;
}

export const DEFAULT_LOGO_CROP_STATE: LogoCropState = {
  zoom: 1,
  offsetX: 0,
  offsetY: 0,
  rotation: 0,
  flipX: false,
  shape: 'rounded',
  background: 'transparent',
  fitMode: 'cover',
};

export const MAX_LOGO_UPLOAD_BYTES = 5 * 1024 * 1024;
export const OUTPUT_LOGO_SIZE_PX = 512;

export function normalizeRotationDeg(deg: number): number {
  const n = ((Math.round(deg / 90) * 90) % 360 + 360) % 360;
  return n;
}

/**
 * Computes the effective rotated image dimensions for cover/contain math.
 */
export function getEffectiveImageSize(
  naturalW: number,
  naturalH: number,
  rotationDeg: number
): { width: number; height: number } {
  const safeW = Math.max(1, naturalW);
  const safeH = Math.max(1, naturalH);
  const norm = normalizeRotationDeg(rotationDeg);
  if (norm === 90 || norm === 270) {
    return { width: safeH, height: safeW };
  }
  return { width: safeW, height: safeH };
}

/**
 * Clamps normalized pan offsets (in output pixels relative to frame center) so
 * in `cover` mode the image always fills the crop box with zero unintended blank edges,
 * and in `contain` mode the image stays reasonably anchored near the frame.
 */
export function clampLogoCropOffset(params: {
  naturalW: number;
  naturalH: number;
  frameSize: number;
  zoom: number;
  rotation: number;
  fitMode: 'cover' | 'contain';
  offsetX: number;
  offsetY: number;
}): { offsetX: number; offsetY: number } {
  const { naturalW, naturalH, frameSize, zoom, rotation, fitMode, offsetX, offsetY } = params;
  const safeZoom = Math.max(1, Math.min(4, Number.isFinite(zoom) ? zoom : 1));
  const eff = getEffectiveImageSize(naturalW, naturalH, rotation);
  const baseScale =
    fitMode === 'contain'
      ? Math.min(frameSize / eff.width, frameSize / eff.height)
      : Math.max(frameSize / eff.width, frameSize / eff.height);
  const renderedW = eff.width * baseScale * safeZoom;
  const renderedH = eff.height * baseScale * safeZoom;

  const maxX =
    fitMode === 'cover'
      ? Math.max(0, (renderedW - frameSize) / 2)
      : frameSize * 0.45 * safeZoom;
  const maxY =
    fitMode === 'cover'
      ? Math.max(0, (renderedH - frameSize) / 2)
      : frameSize * 0.45 * safeZoom;

  return {
    offsetX: Math.max(-maxX, Math.min(maxX, Number.isFinite(offsetX) ? offsetX : 0)),
    offsetY: Math.max(-maxY, Math.min(maxY, Number.isFinite(offsetY) ? offsetY : 0)),
  };
}

/**
 * Computes exact draw dimensions and center coordinates (in unrotated source space)
 * to paint an image into a square canvas of `frameSize x frameSize`.
 */
export function computeLogoDrawRect(params: {
  naturalW: number;
  naturalH: number;
  frameSize: number;
  state: LogoCropState;
}): LogoDrawRect {
  const { naturalW, naturalH, frameSize, state } = params;
  const safeW = Math.max(1, naturalW);
  const safeH = Math.max(1, naturalH);
  const safeZoom = Math.max(1, Math.min(4, Number.isFinite(state.zoom) ? state.zoom : 1));
  const rotation = normalizeRotationDeg(state.rotation);
  const eff = getEffectiveImageSize(safeW, safeH, rotation);

  // Padding factor for contain mode so rectangular wordmarks breathe cleanly inside a badge
  const targetBox = state.fitMode === 'contain' ? frameSize * 0.88 : frameSize;
  const baseScale =
    state.fitMode === 'contain'
      ? Math.min(targetBox / eff.width, targetBox / eff.height)
      : Math.max(frameSize / eff.width, frameSize / eff.height);

  const scale = baseScale * safeZoom;
  const clamped = clampLogoCropOffset({
    naturalW: safeW,
    naturalH: safeH,
    frameSize,
    zoom: safeZoom,
    rotation,
    fitMode: state.fitMode,
    offsetX: state.offsetX,
    offsetY: state.offsetY,
  });

  return {
    drawW: safeW * scale,
    drawH: safeH * scale,
    centerX: frameSize / 2 + clamped.offsetX,
    centerY: frameSize / 2 + clamped.offsetY,
    rotationRad: (rotation * Math.PI) / 180,
    flipX: Boolean(state.flipX),
  };
}

export function validateLogoFile(file: { type: string; size: number }): string | null {
  const allowed = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/svg+xml'];
  if (!file.type || (!allowed.includes(file.type.toLowerCase()) && !file.type.startsWith('image/'))) {
    return 'Please select a PNG, JPG, WebP, or SVG image for your institute logo.';
  }
  if (file.size <= 0) {
    return 'The selected image file is empty.';
  }
  if (file.size > MAX_LOGO_UPLOAD_BYTES) {
    return 'Logo image must be 5 MB or smaller.';
  }
  return null;
}

/**
 * Draws a cropped, transformed logo onto a square canvas and exports a crisp PNG Blob + Data URL.
 */
export function renderCroppedLogoCanvas(params: {
  image: HTMLImageElement;
  state: LogoCropState;
  outputSize?: number;
  previewFrameSize?: number;
}): { canvas: HTMLCanvasElement; dataUrl: string } {
  const {
    image,
    state,
    outputSize = OUTPUT_LOGO_SIZE_PX,
    previewFrameSize = 280,
  } = params;
  const canvas = document.createElement('canvas');
  canvas.width = outputSize;
  canvas.height = outputSize;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize image cropping canvas.');
  }

  const ratio = outputSize / Math.max(1, previewFrameSize);
  const scaledState: LogoCropState = {
    ...state,
    offsetX: state.offsetX * ratio,
    offsetY: state.offsetY * ratio,
  };

  ctx.clearRect(0, 0, outputSize, outputSize);

  ctx.save();
  // Clip to selected badge shape
  if (state.shape === 'circle') {
    ctx.beginPath();
    ctx.arc(outputSize / 2, outputSize / 2, outputSize / 2, 0, Math.PI * 2);
    ctx.closePath();
    ctx.clip();
  } else if (state.shape === 'rounded') {
    const r = Math.round(outputSize * 0.14);
    ctx.beginPath();
    ctx.moveTo(r, 0);
    ctx.lineTo(outputSize - r, 0);
    ctx.quadraticCurveTo(outputSize, 0, outputSize, r);
    ctx.lineTo(outputSize, outputSize - r);
    ctx.quadraticCurveTo(outputSize, outputSize, outputSize - r, outputSize);
    ctx.lineTo(r, outputSize);
    ctx.quadraticCurveTo(0, outputSize, 0, outputSize - r);
    ctx.lineTo(0, r);
    ctx.quadraticCurveTo(0, 0, r, 0);
    ctx.closePath();
    ctx.clip();
  }

  if (state.background === 'white') {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, outputSize, outputSize);
  }

  const rect = computeLogoDrawRect({
    naturalW: image.naturalWidth || image.width || outputSize,
    naturalH: image.naturalHeight || image.height || outputSize,
    frameSize: outputSize,
    state: scaledState,
  });

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.translate(rect.centerX, rect.centerY);
  ctx.rotate(rect.rotationRad);
  if (rect.flipX) {
    ctx.scale(-1, 1);
  }
  ctx.drawImage(image, -rect.drawW / 2, -rect.drawH / 2, rect.drawW, rect.drawH);
  ctx.restore();

  return {
    canvas,
    dataUrl: canvas.toDataURL('image/png'),
  };
}

export function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('Could not encode cropped logo image.'));
          return;
        }
        resolve(blob);
      },
      'image/png',
      1
    );
  });
}
