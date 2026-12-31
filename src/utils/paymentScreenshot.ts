export const PAYMENT_SCREENSHOT_MAX_SIDE = 1400;
export const PAYMENT_SCREENSHOT_QUALITY = 0.82;

export function computeResizedScreenshotDimensions(
  width: number,
  height: number,
  maxSide: number = PAYMENT_SCREENSHOT_MAX_SIDE,
): { width: number; height: number; resized: boolean } {
  const safeW = Math.max(1, Math.round(width));
  const safeH = Math.max(1, Math.round(height));
  const longest = Math.max(safeW, safeH);
  if (longest <= maxSide) {
    return { width: safeW, height: safeH, resized: false };
  }
  const scale = maxSide / longest;
  return {
    width: Math.max(1, Math.round(safeW * scale)),
    height: Math.max(1, Math.round(safeH * scale)),
    resized: true,
  };
}

function replaceFileExtension(name: string, ext: string): string {
  const clean = name.trim() || 'receipt';
  const dot = clean.lastIndexOf('.');
  return dot > 0 ? `${clean.slice(0, dot)}.${ext}` : `${clean}.${ext}`;
}

function encodeCanvasToReceiptFile(
  canvas: HTMLCanvasElement,
  originalFile: File,
  wasResized: boolean,
  lowerType: string,
): Promise<File> {
  const finishWithBlob = (blob: Blob | null, targetMime: 'image/webp' | 'image/jpeg') => {
    if (!blob) return originalFile;
    // Never bloat an already properly-sized JPEG/WebP if re-encoding came out larger
    if (
      !wasResized &&
      (lowerType === 'image/webp' || lowerType === 'image/jpeg' || lowerType === 'image/jpg') &&
      blob.size >= originalFile.size
    ) {
      return originalFile;
    }
    const ext = targetMime === 'image/webp' ? 'webp' : 'jpg';
    return new File([blob], replaceFileExtension(originalFile.name, ext), {
      type: targetMime,
      lastModified: Date.now(),
    });
  };

  return new Promise<File>((resolve) => {
    canvas.toBlob(
      (webpBlob) => {
        if (webpBlob && webpBlob.type === 'image/webp') {
          resolve(finishWithBlob(webpBlob, 'image/webp'));
          return;
        }
        canvas.toBlob(
          (jpegBlob) => resolve(finishWithBlob(jpegBlob, 'image/jpeg')),
          'image/jpeg',
          PAYMENT_SCREENSHOT_QUALITY,
        );
      },
      'image/webp',
      PAYMENT_SCREENSHOT_QUALITY,
    );
  });
}

function drawSourceToCanvas(
  source: CanvasImageSource,
  sourceWidth: number,
  sourceHeight: number,
): { canvas: HTMLCanvasElement | null; resized: boolean } {
  const dims = computeResizedScreenshotDimensions(
    sourceWidth,
    sourceHeight,
    PAYMENT_SCREENSHOT_MAX_SIDE,
  );
  const canvas = document.createElement('canvas');
  canvas.width = dims.width;
  canvas.height = dims.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return { canvas: null, resized: dims.resized };

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, dims.width, dims.height);
  ctx.drawImage(source, 0, 0, dims.width, dims.height);
  return { canvas, resized: dims.resized };
}

/**
 * Resizes large payment screenshots proportionally so the longest side is at most
 * 1400px (respecting mobile EXIF orientation and without cropping) and re-encodes
 * as image/webp or image/jpeg at 82% quality so Transaction IDs, amounts, and bank
 * names remain crisp and readable.
 */
export async function optimizePaymentScreenshot(file: File): Promise<File> {
  const lowerType = (file.type || '').split(';')[0].trim().toLowerCase();
  if (!lowerType.startsWith('image/') || lowerType === 'image/svg+xml') {
    return file;
  }

  // Prefer createImageBitmap with EXIF orientation support so phone camera receipts stay upright
  if (typeof createImageBitmap === 'function') {
    let bitmap: ImageBitmap | null = null;
    try {
      bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      const { canvas, resized } = drawSourceToCanvas(bitmap, bitmap.width, bitmap.height);
      const alreadyEfficient =
        (lowerType === 'image/webp' || lowerType === 'image/jpeg' || lowerType === 'image/jpg') &&
        !resized &&
        file.size <= 450 * 1024;
      if (alreadyEfficient || !canvas) {
        return file;
      }
      return await encodeCanvasToReceiptFile(canvas, file, resized, lowerType);
    } catch {
      // Fall through to FileReader + HTMLImageElement fallback
    } finally {
      bitmap?.close();
    }
  }

  return new Promise<File>((resolve) => {
    if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
      resolve(file);
      return;
    }
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    const cleanup = () => {
      try {
        URL.revokeObjectURL(objectUrl);
      } catch {
        // Ignore revoke errors
      }
    };
    img.onerror = () => {
      cleanup();
      resolve(file);
    };
    img.onload = async () => {
      try {
        const { canvas, resized } = drawSourceToCanvas(
          img,
          img.naturalWidth || img.width,
          img.naturalHeight || img.height,
        );
        const alreadyEfficient =
          (lowerType === 'image/webp' || lowerType === 'image/jpeg' || lowerType === 'image/jpg') &&
          !resized &&
          file.size <= 450 * 1024;
        if (alreadyEfficient || !canvas) {
          resolve(file);
          return;
        }
        resolve(await encodeCanvasToReceiptFile(canvas, file, resized, lowerType));
      } catch {
        resolve(file);
      } finally {
        cleanup();
      }
    };
    img.src = objectUrl;
  });
}
