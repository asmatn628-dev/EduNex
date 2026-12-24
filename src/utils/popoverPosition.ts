export interface HeaderPopoverPosition {
  top: number;
  left: number;
  width: number;
  maxHeight: number;
}

export function computeHeaderPopoverPosition(params: {
  triggerRect: { top: number; bottom: number; left: number; right: number };
  viewportWidth: number;
  viewportHeight: number;
  panelWidth: number;
  margin?: number;
  gap?: number;
  maxPanelHeight?: number;
}): HeaderPopoverPosition {
  const margin = params.margin ?? 12;
  const gap = params.gap ?? 8;
  const maxPanelHeight = params.maxPanelHeight ?? 640;

  const vw = Math.max(280, Math.floor(params.viewportWidth));
  const vh = Math.max(360, Math.floor(params.viewportHeight));
  const maxAllowedWidth = Math.max(240, vw - margin * 2);

  // On narrow viewports (< 640px), span edge-to-edge within safe horizontal margins.
  const width =
    vw < 640 ? maxAllowedWidth : Math.min(params.panelWidth, maxAllowedWidth);

  const idealLeft = vw < 640 ? margin : params.triggerRect.right - width;
  const left = Math.round(
    Math.max(margin, Math.min(idealLeft, vw - margin - width))
  );

  const rawTop = params.triggerRect.bottom + gap;
  const top = Math.round(Math.max(margin, Math.min(rawTop, vh - 200)));
  const maxHeight = Math.round(
    Math.min(maxPanelHeight, Math.max(220, vh - top - margin))
  );

  return { top, left, width: Math.round(width), maxHeight };
}
