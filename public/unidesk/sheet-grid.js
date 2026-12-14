/**
 * sheet-grid.js
 * ---------------------------------------------------------------------------
 * Pure image helpers for scanned result sheets ("Index No | Grade" tables).
 * They work on plain grayscale arrays, so they run in the browser (canvas pixels) and in Node tests.
 *
 *   toGray(rgba, w, h)             -> Uint8Array
 *   findTables(gray, w, h)         -> [{ xs:[...column lines], ys:[...row lines] }]
 *   cropCell(gray, w, h, box, o)   -> { data, width, height }  upscaled, black text on white, borders trimmed
 */

export function toGray(rgba, w, h) {
  const g = new Uint8Array(w * h);
  for (let i = 0, p = 0; i < g.length; i++, p += 4) g[i] = (rgba[p] * 299 + rgba[p + 1] * 587 + rgba[p + 2] * 114) / 1000;
  return g;
}

/** Otsu threshold for a grayscale image (0-255). */
export function otsu(gray) {
  const hist = new Array(256).fill(0);
  for (let i = 0; i < gray.length; i++) hist[gray[i]]++;
  const total = gray.length;
  let sum = 0;
  for (let t = 0; t < 256; t++) sum += t * hist[t];
  let sumB = 0, wB = 0, best = 0, thr = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t]; if (!wB) continue;
    const wF = total - wB; if (!wF) break;
    sumB += t * hist[t];
    const between = wB * wF * ((sumB / wB - (sum - sumB) / wF) ** 2);
    if (between > best) { best = between; thr = t; }
  }
  return thr;
}

/** Group sorted positions that are closer than `gap` and return the centre of each group. */
function clusters(positions, gap) {
  const out = [];
  let cur = [];
  for (const p of positions) {
    if (cur.length && p - cur[cur.length - 1] > gap) { out.push(cur); cur = []; }
    cur.push(p);
  }
  if (cur.length) out.push(cur);
  return out.map((c) => Math.round((c[0] + c[c.length - 1]) / 2));
}

/**
 * Find the grid lines of every table on the page.
 * A "horizontal line" is a row where a long unbroken dark run exists; the same for vertical lines.
 * Tables are told apart by the vertical lines: lines are split into groups separated by a wide gap.
 */
export function findTables(gray, w, h) {
  const thr = Math.min(Math.max(otsu(gray), 110), 170);
  const dark = (x, y) => gray[y * w + x] < thr;
  const minH = Math.round(w * 0.12), minV = Math.round(h * 0.08);
  const hRuns = [], vRuns = [];
  const maxBreak = Math.round(h * 0.006);
  // every long dark run counts (two tables can share the same rows)
  for (let y = 0; y < h; y++) {
    let x = 0;
    while (x < w) {
      if (dark(x, y)) { const s0 = x; while (x < w && dark(x, y)) x++; if (x - s0 >= minH) hRuns.push({ y, x0: s0, x1: x }); } else x++;
    }
  }
  for (let x = 0; x < w; x++) {
    let y = 0;
    while (y < h) {
      if (!dark(x, y)) { y++; continue; }
      // Some sheets draw every row as its own box, so a column line is broken by small gaps: bridge those.
      const s0 = y;
      let end = y, inked = 0;
      while (y < h && y - end <= maxBreak) { if (dark(x, y)) { end = y + 1; inked++; } y++; }
      // A broken ruling line is still mostly ink; letters stacked over several rows are mostly gaps.
      if (end - s0 >= minV && inked >= (end - s0) * 0.8) vRuns.push({ x, y0: s0, y1: end });
      y = end;
    }
  }
  // Tables are told apart by the x-range their horizontal lines cover (two tables side by side have different ranges).
  const tol = Math.max(8, Math.round(w * 0.012));
  const ranges = [];
  for (const r of hRuns) {
    const hit = ranges.find((g) => Math.abs(g.x0 - r.x0) <= tol && Math.abs(g.x1 - r.x1) <= tol);
    if (hit) hit.ys.push(r.y); else ranges.push({ x0: r.x0, x1: r.x1, ys: [r.y] });
  }
  const gapY = Math.max(3, Math.round(h * 0.004));
  const tables = [];
  for (const g of ranges) {
    const ys = clusters(g.ys, gapY);
    if (ys.length < 3) continue;
    const xs = clusters(vRuns.filter((v) => v.x >= g.x0 - tol && v.x <= g.x1 + tol).map((v) => v.x), Math.max(3, Math.round(w * 0.006)));
    if (xs.length >= 2) tables.push({ xs, ys, y0: ys[0], y1: ys[ys.length - 1] });
  }
  // Tables side by side share the same top and bottom (one of them may have lost some row lines in the scan).
  if (tables.length) {
    const top = Math.min(...tables.map((t) => t.y0)), bottom = Math.max(...tables.map((t) => t.y1));
    const m = Math.round(h * 0.004);
    // A scan can lose the bottom border of the last row, so the table is read one row-height further down (blank space is harmless).
    const gaps = tables.flatMap((t) => t.ys.slice(1).map((y, i) => y - t.ys[i])).sort((a, b) => a - b);
    const rowH = gaps.length ? gaps[Math.floor(gaps.length / 2)] : 0;
    tables.forEach((t) => { t.y0 = Math.max(0, top - m); t.y1 = Math.min(h, bottom + m + Math.round(rowH * 1.1)); });
  }
  return tables.sort((a, b) => a.xs[0] - b.xs[0]);
}

/**
 * Crop one cell, drop its border, binarize (Otsu on the cell), upscale and pad with white.
 * box = { x0, y0, x1, y1 } in source pixels.
 */
export function cropCell(gray, w, h, box, { scale = 4, trim = 3, pad = 12 } = {}) {
  const x0 = Math.max(0, Math.round(box.x0) + trim), x1 = Math.min(w, Math.round(box.x1) - trim);
  const y0 = Math.max(0, Math.round(box.y0) + trim), y1 = Math.min(h, Math.round(box.y1) - trim);
  const cw = x1 - x0, ch = y1 - y0;
  if (cw < 4 || ch < 4) return null;
  const sub = new Uint8Array(cw * ch);
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) sub[y * cw + x] = gray[(y0 + y) * w + (x0 + x)];
  const thr = Math.min(Math.max(otsu(sub), 110), 170);
  const W = cw * scale + pad * 2, H = ch * scale + pad * 2;
  const out = new Uint8Array(W * H).fill(255);
  for (let y = 0; y < ch * scale; y++) {
    const sy = Math.min(ch - 1, Math.floor(y / scale));
    for (let x = 0; x < cw * scale; x++) {
      const sx = Math.min(cw - 1, Math.floor(x / scale));
      // bilinear-ish smoothing is not needed: the threshold is applied to the nearest source pixel
      out[(y + pad) * W + (x + pad)] = sub[sy * cw + sx] < thr ? 0 : 255;
    }
  }
  return { data: out, width: W, height: H };
}

/** Cells of a table: one row per pair of horizontal lines; columns from consecutive vertical lines. The header row is returned separately. */
export function tableCells(table) {
  const rows = [];
  for (let r = 0; r + 1 < table.ys.length; r++) {
    const cols = [];
    for (let c = 0; c + 1 < table.xs.length; c++) cols.push({ x0: table.xs[c], x1: table.xs[c + 1], y0: table.ys[r], y1: table.ys[r + 1] });
    rows.push(cols);
  }
  return rows;
}

/**
 * Prepare one table COLUMN for OCR: crop, smooth-upscale, binarize, and wipe the long ruling lines.
 * Reading a whole column at once (instead of cell by cell) keeps the number of OCR calls small and
 * does not depend on every row line being detected.
 */
export function prepareColumn(gray, w, h, box, { scale = 4, trim = 4, pad = 24 } = {}) {
  const x0 = Math.max(0, Math.round(box.x0) + trim), x1 = Math.min(w, Math.round(box.x1) - trim);
  const y0 = Math.max(0, Math.round(box.y0)), y1 = Math.min(h, Math.round(box.y1));
  const cw = x1 - x0, ch = y1 - y0;
  if (cw < 8 || ch < 8) return null;
  const W = cw * scale, H = ch * scale;
  const up = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    const fy = Math.min(ch - 1.001, (y + 0.5) / scale - 0.5), iy = Math.max(0, Math.floor(fy)), ty = Math.max(0, fy - iy);
    for (let x = 0; x < W; x++) {
      const fx = Math.min(cw - 1.001, (x + 0.5) / scale - 0.5), ix = Math.max(0, Math.floor(fx)), tx = Math.max(0, fx - ix);
      const a = gray[(y0 + iy) * w + x0 + ix], b = gray[(y0 + iy) * w + x0 + ix + 1], c = gray[(y0 + iy + 1) * w + x0 + ix], d = gray[(y0 + iy + 1) * w + x0 + ix + 1];
      up[y * W + x] = a * (1 - tx) * (1 - ty) + b * tx * (1 - ty) + c * (1 - tx) * ty + d * tx * ty;
    }
  }
  const thr = Math.min(Math.max(otsu(up), 110), 170);
  const bin = new Uint8Array(W * H);
  for (let i = 0; i < bin.length; i++) bin[i] = up[i] < thr ? 1 : 0;
  // wipe long horizontal and vertical ruling lines
  const wipe = new Uint8Array(W * H);
  const minRunH = Math.round(W * 0.5), minRunV = Math.round(H * 0.35);
  for (let y = 0; y < H; y++) { let x = 0; while (x < W) { if (bin[y * W + x]) { const s0 = x; while (x < W && bin[y * W + x]) x++; if (x - s0 >= minRunH) for (let k = s0; k < x; k++) wipe[y * W + k] = 1; } else x++; } }
  for (let x = 0; x < W; x++) { let y = 0; while (y < H) { if (bin[y * W + x]) { const s0 = y; while (y < H && bin[y * W + x]) y++; if (y - s0 >= minRunV) for (let k = s0; k < y; k++) wipe[k * W + x] = 1; } else y++; } }
  const PW = W + pad * 2, PH = H + pad * 2;
  const out = new Uint8Array(PW * PH).fill(255);
  const grow = 2 * scale / 2; // lines are a few pixels thick after upscaling
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (!bin[y * W + x]) continue;
    let near = false;
    if (wipe[y * W + x]) near = true;
    else for (let dy = -grow; dy <= grow && !near; dy += grow) for (let dx = -grow; dx <= grow; dx += grow) { const yy = y + dy, xx = x + dx; if (yy >= 0 && yy < H && xx >= 0 && xx < W && wipe[yy * W + xx]) { near = true; break; } }
    if (!near) out[(y + pad) * PW + x + pad] = 0;
  }
  return { data: out, width: PW, height: PH, scale, pad };
}
