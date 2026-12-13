export const clampZoom = z => Math.min(64, Math.max(0.1, z || 1));
export function fitZoom(mode, w, h, vw, vh, rot = 0) {
  if (rot % 180) [w, h] = [h, w];
  return clampZoom(mode === 'width' ? vw / w : mode === 'height' ? vh / h : mode === 'fit' ? Math.min(vw / w, vh / h) : 1);
}
/** Keeps the point under the cursor still; cx/cy are measured from the stage centre. */
export const zoomAt = (s, z, cx = 0, cy = 0) => ({ zoom: z, x: cx - (cx - s.x) * z / s.zoom, y: cy - (cy - s.y) * z / s.zoom });
export const step = (i, d, n) => (i + d + n) % n;
