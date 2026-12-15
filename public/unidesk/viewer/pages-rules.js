// Page plan for the page manager: which pages the new file gets, in what order, turned how far.
// An entry is { id, src, page, turn }: `src` picks the source file, `page` is 0-based.
export const planFor = (src, count) => Array.from({ length: count }, (_, page) => ({ id: `${src}:${page}`, src, page, turn: 0 }));

/** Moves the picked pages one step (-1 earlier, 1 later) and keeps their order. */
export function move(plan, picked, step) {
  const out = [...plan], order = [...out.keys()];
  for (const i of step > 0 ? order.reverse() : order) {
    const j = i + step;
    if (picked.has(out[i].id) && out[j] && !picked.has(out[j].id)) [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
export const rotate = (plan, picked, degrees = 90) => plan.map(p => picked.has(p.id) ? { ...p, turn: (p.turn + degrees + 360) % 360 } : p);
export const remove = (plan, picked) => plan.filter(p => !picked.has(p.id));
export const only = (plan, picked) => plan.filter(p => picked.has(p.id));

/** "1-3, 7" -> the page positions (1-based) that exist. */
export function parseRange(text, total) {
  const out = new Set();
  for (const part of String(text).split(',')) {
    const m = part.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/);
    if (!m) continue;
    const a = +m[1], b = +(m[2] ?? m[1]);
    for (let n = Math.max(1, Math.min(a, b)); n <= Math.min(total, Math.max(a, b)); n++) out.add(n);
  }
  return [...out].sort((x, y) => x - y);
}
