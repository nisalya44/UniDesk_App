export const MIN_ZOOM = 0.1, MAX_ZOOM = 64;
export const clampZoom = z => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number(z) || 1));
export const clampPage = (n, total) => Math.min(total, Math.max(1, Math.round(Number(n)) || 1));
export function fitZoom(mode, page, view, columns = 1) {
  const w = (view.width - 32 - 12 * (columns - 1)) / columns / page.width, h = (view.height - 32) / page.height;
  return clampZoom(mode === 'width' ? w : mode === 'page' ? Math.min(w, h) : 1);
}
/** Canvas pixel ratio, capped so very high zoom cannot exhaust memory. */
export const outputScale = (w, h, dpr = 1) => Math.min(dpr, Math.sqrt(16e6 / (w * h)));
