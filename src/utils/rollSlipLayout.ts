export interface RectBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface RollSlipLayoutInput {
  slipY: number;
  slipH: number;
  marginX: number;
  slipW: number;
  perPage: 2 | 3 | 4;
  hasRibbon: boolean;
  showPhoto: boolean;
  metaRowCount: number; // e.g., 1..3 rows below student name
  hasInstructions: boolean;
  showSignatures: boolean;
}

export interface RollSlipLayoutGeometry {
  headerH: number;
  ribbonY: number;
  ribbonH: number;
  bodyTop: number;
  photoRect: RectBox | null;
  textX: number;
  textMaxW: number;
  nameY: number;
  metaStartY: number;
  rowStep: number;
  detailsBottom: number;
  instructionsRect: RectBox | null;
  signatureY: number | null;
}

export function boxesOverlap(a: RectBox, b: RectBox): boolean {
  return (
    a.x < b.x + b.w &&
    a.x + a.w > b.x &&
    a.y < b.y + b.h &&
    a.y + a.h > b.y
  );
}

export function computeRollSlipLayoutGeometry(
  input: RollSlipLayoutInput
): RollSlipLayoutGeometry {
  const {
    slipY,
    slipH,
    marginX,
    slipW,
    perPage,
    hasRibbon,
    showPhoto,
    metaRowCount,
    hasInstructions,
    showSignatures,
  } = input;

  const headerH = perPage === 4 ? 32 : perPage === 3 ? 38 : 42;
  const ribbonY = slipY + headerH;
  const ribbonH = hasRibbon ? 3 : 0;
  const bodyTop = ribbonY + ribbonH + (perPage === 4 ? 8 : 10);

  const instrH = hasInstructions ? (perPage === 4 ? 19 : 22) : 0;
  const instrGap = hasInstructions ? (perPage === 4 ? 5 : 7) : 0;
  const sigReserve = showSignatures ? (perPage === 4 ? 25 : 28) : 8;
  const signatureY = showSignatures ? slipY + slipH - (perPage === 4 ? 16 : 18) : null;

  const maxContentBottom = slipY + slipH - sigReserve - instrH - instrGap;
  const desiredPhotoH = perPage === 4 ? 50 : perPage === 3 ? 62 : 76;
  const availablePhotoH = Math.max(36, maxContentBottom - bodyTop);
  const photoH = Math.min(desiredPhotoH, availablePhotoH);
  const photoW = Math.round(photoH * 0.84 * 10) / 10;

  const photoRect: RectBox | null = showPhoto
    ? {
        x: marginX + 12,
        y: bodyTop,
        w: photoW,
        h: photoH,
      }
    : null;

  const textX = photoRect ? photoRect.x + photoRect.w + 13 : marginX + 14;
  const textMaxW = Math.max(120, marginX + slipW - 14 - textX);

  const nameY = bodyTop + (perPage === 4 ? 10 : 12);
  const rows = Math.max(1, Math.min(4, metaRowCount));
  const rawMetaStartY = bodyTop + (perPage === 4 ? 24 : 28);
  const maxRowsSpace = Math.max(24, maxContentBottom - rawMetaStartY);
  const defaultRowStep = perPage === 4 ? 13.5 : perPage === 3 ? 16.5 : 19.5;
  const rowStep = Math.min(
    defaultRowStep,
    rows > 1 ? maxRowsSpace / (rows - 1 + 0.4) : defaultRowStep
  );
  const metaStartY = rawMetaStartY;
  const detailsBottom = metaStartY + (rows - 1) * rowStep + 4;

  const photoBottom = photoRect ? photoRect.y + photoRect.h : bodyTop;
  const contentBottom = Math.max(detailsBottom, photoBottom);

  let instructionsRect: RectBox | null = null;
  if (hasInstructions) {
    const rawInstrY = contentBottom + instrGap;
    const maxInstrY = slipY + slipH - sigReserve - instrH;
    const instrY = Math.max(photoBottom + 4, Math.min(rawInstrY, maxInstrY));
    instructionsRect = {
      x: marginX + 12,
      y: instrY,
      w: slipW - 24,
      h: instrH,
    };
  }

  return {
    headerH,
    ribbonY,
    ribbonH,
    bodyTop,
    photoRect,
    textX,
    textMaxW,
    nameY,
    metaStartY,
    rowStep,
    detailsBottom,
    instructionsRect,
    signatureY,
  };
}
