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

/**
 * Resizes large payment screenshots proportionally so the longest side is at most
 * 1400px (without cropping) and re-encodes as image/webp or image/jpeg at 82%
 * quality so Transaction IDs, amounts, and bank names remain crisp and readable.
 */
export async function optimizePaymentScreenshot(file: File): Promise<File> {
  const lowerType = (file.type || '').toLowerCase();
  if (!lowerType.startsWith('image/') || lowerType === 'image/svg+xml') {
    return file;
  }

  return new Promise<File>((resolve) => {
    const reader = new FileReader();
    reader.onerror = () => resolve(file);
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => resolve(file);
      img.onload = () => {
        const dims = computeResizedScreenshotDimensions(
          img.naturalWidth || img.width,
          img.naturalHeight || img.height,
          PAYMENT_SCREENSHOT_MAX_SIDE,
        );

        // Keep already small webp/jpeg files untouched to avoid needless double lossy encoding
        const alreadyEfficient =
          (lowerType === 'image/webp' || lowerType === 'image/jpeg' || lowerType === 'image/jpg') &&
          !dims.resized &&
          file.size <= 450 * 1024;
        if (alreadyEfficient) {
          resolve(file);
          return;
        }

        const canvas = document.createElement('canvas');
        canvas.width = dims.width;
        canvas.height = dims.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(file);
          return;
        }

        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, dims.width, dims.height);
        ctx.drawImage(img, 0, 0, dims.width, dims.height);

        const finishWithBlob = (blob: Blob | null, targetMime: 'image/webp' | 'image/jpeg') => {
          if (!blob) {
            resolve(file);
            return;
          }
          const ext = targetMime === 'image/webp' ? 'webp' : 'jpg';
          resolve(
            new File([blob], replaceFileExtension(file.name, ext), {
              type: targetMime,
              lastModified: Date.now(),
            }),
          );
        };

        canvas.toBlob(
          (webpBlob) => {
            if (webpBlob && webpBlob.type === 'image/webp') {
              finishWithBlob(webpBlob, 'image/webp');
              return;
            }
            canvas.toBlob(
              (jpegBlob) => finishWithBlob(jpegBlob, 'image/jpeg'),
              'image/jpeg',
              PAYMENT_SCREENSHOT_QUALITY,
            );
          },
          'image/webp',
          PAYMENT_SCREENSHOT_QUALITY,
        );
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}
