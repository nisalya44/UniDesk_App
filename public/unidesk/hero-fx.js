// Dashboard banner effect: drifting dots that link to each other and to the pointer.
// Kept cheap on purpose: few dots, 30 fps, no layout reads in pointer events,
// and the frame loop fully stops when nobody can see the banner.
const FRAME_MS = 1000 / 30;
const LINK = 105, REACH = 150, MIN_DOTS = 14, MAX_DOTS = 36;

export const dotCount = (w, h) => Math.max(MIN_DOTS, Math.min(MAX_DOTS, Math.round(w * h / 17000)));

export function mountHeroFx(canvas, win = window) {
  const doc = win.document, host = canvas.parentElement, ctx = canvas.getContext('2d');
  // The workspace runs inside an iframe, so ask the outer window about focus.
  let top = win;
  try { if (win.top.document) top = win.top; } catch { /* cross-origin parent */ }
  const still = win.matchMedia('(prefers-reduced-motion: reduce)');

  let w = 0, h = 0, dots = [], raf = 0, last = 0, onScreen = true;
  let color = '', colorDirty = true, rect = null;
  const pointer = { x: 0, y: 0, inside: false };

  const makeDot = () => {
    const x = Math.random() * w, y = Math.random() * h;
    return { x, y, vx: (Math.random() - .5) * .7, vy: (Math.random() - .5) * .7, ox: 0, oy: 0, px: x, py: y, r: Math.random() * 1.3 + .8 };
  };

  function resize(nextW, nextH) {
    if (!nextW || !nextH) return;
    const sx = w ? nextW / w : 1, sy = h ? nextH / h : 1;
    w = nextW; h = nextH; rect = null;
    const dpr = Math.min(1.5, win.devicePixelRatio || 1);
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const n = dotCount(w, h);
    for (const d of dots) { d.x *= sx; d.y *= sy; }
    dots.length = Math.min(dots.length, n);
    while (dots.length < n) dots.push(makeDot());
    paint();
  }

  const line = (ax, ay, bx, by, alpha) => {
    ctx.globalAlpha = alpha; ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
  };

  function paint() {
    if (colorDirty) { color = win.getComputedStyle(canvas).color; colorDirty = false; }
    // The only layout read, done at most once per frame and only after a scroll or resize.
    let mx = 0, my = 0;
    if (pointer.inside) {
      rect ||= host.getBoundingClientRect();
      // Scaling by rect size keeps the position right when the UI is zoomed.
      mx = (pointer.x - rect.left) * w / (rect.width || w);
      my = (pointer.y - rect.top) * h / (rect.height || h);
    }
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = ctx.strokeStyle = color;
    ctx.lineWidth = 1;

    ctx.globalAlpha = .7;
    ctx.beginPath();
    for (const d of dots) {
      // Dots lean toward the pointer and ease back; they never pile up on it.
      let tx = 0, ty = 0;
      if (pointer.inside) {
        const dx = mx - d.x, dy = my - d.y, dist = Math.hypot(dx, dy);
        if (dist < REACH) { const pull = .35 * (1 - dist / REACH); tx = dx * pull; ty = dy * pull; }
      }
      d.ox += (tx - d.ox) * .12; d.oy += (ty - d.oy) * .12;
      d.px = d.x + d.ox; d.py = d.y + d.oy;
      ctx.moveTo(d.px + d.r, d.py);
      ctx.arc(d.px, d.py, d.r, 0, Math.PI * 2);
    }
    ctx.fill();

    for (let i = 0; i < dots.length; i++) {
      const a = dots[i];
      for (let j = i + 1; j < dots.length; j++) {
        const b = dots[j], dx = a.px - b.px, dy = a.py - b.py, d2 = dx * dx + dy * dy;
        if (d2 < LINK * LINK) line(a.px, a.py, b.px, b.py, .3 * (1 - Math.sqrt(d2) / LINK));
      }
      if (pointer.inside) {
        const dist = Math.hypot(a.px - mx, a.py - my);
        if (dist < REACH) line(a.px, a.py, mx, my, .65 * (1 - dist / REACH));
      }
    }
    ctx.globalAlpha = 1;
  }

  function frame(now) {
    raf = win.requestAnimationFrame(frame);
    if (now - last < FRAME_MS - 1) return;
    last = now;
    for (const d of dots) {
      d.x += d.vx; d.y += d.vy;
      if (d.x < 0 || d.x > w) { d.vx *= -1; d.x = Math.max(0, Math.min(w, d.x)); }
      if (d.y < 0 || d.y > h) { d.vy *= -1; d.y = Math.max(0, Math.min(h, d.y)); }
    }
    paint();
  }

  // Start or stop the loop to match what can actually be seen.
  function sync() {
    const run = onScreen && !doc.hidden && !still.matches && top.document.hasFocus();
    if (run && !raf) raf = win.requestAnimationFrame(frame);
    else if (!run && raf) { win.cancelAnimationFrame(raf); raf = 0; }
    if (still.matches) ctx.clearRect(0, 0, w, h);
  }
  // Focus moves between the page and the iframe: check after it has settled.
  let syncTimer = 0;
  const syncSoon = () => { win.clearTimeout(syncTimer); syncTimer = win.setTimeout(sync, 0); };

  const onMove = e => { pointer.x = e.clientX; pointer.y = e.clientY; pointer.inside = true; if (!raf) syncSoon(); };
  const onEnter = e => { rect = null; onMove(e); };
  const onLeave = () => { pointer.inside = false; };
  const onScroll = () => { rect = null; };

  const passive = { passive: true };
  host.addEventListener('pointerenter', onEnter, passive);
  host.addEventListener('pointermove', onMove, passive);
  host.addEventListener('pointerleave', onLeave, passive);
  win.addEventListener('scroll', onScroll, { capture: true, passive: true });
  win.addEventListener('resize', onScroll, passive);
  doc.addEventListener('visibilitychange', sync);
  still.addEventListener('change', sync);
  const windows = [...new Set([win, top])];
  for (const target of windows) { target.addEventListener('focus', syncSoon); target.addEventListener('blur', syncSoon); }

  const ro = new win.ResizeObserver(() => resize(Math.round(host.clientWidth), Math.round(host.clientHeight)));
  const io = new win.IntersectionObserver(entries => { onScreen = entries[entries.length - 1].isIntersecting; sync(); });
  // Theme or accent changes recolour the dots.
  const mo = new win.MutationObserver(() => { colorDirty = true; });
  mo.observe(doc.body, { attributes: true, attributeFilter: ['class', 'style'] });
  mo.observe(doc.documentElement, { attributes: true, attributeFilter: ['class', 'style'] });
  ro.observe(host); io.observe(host);
  resize(host.clientWidth, host.clientHeight);
  sync();

  return () => {
    win.cancelAnimationFrame(raf); raf = 0;
    win.clearTimeout(syncTimer);
    ro.disconnect(); io.disconnect(); mo.disconnect();
    host.removeEventListener('pointerenter', onEnter);
    host.removeEventListener('pointermove', onMove);
    host.removeEventListener('pointerleave', onLeave);
    win.removeEventListener('scroll', onScroll, { capture: true });
    win.removeEventListener('resize', onScroll);
    doc.removeEventListener('visibilitychange', sync);
    still.removeEventListener('change', sync);
    for (const target of windows) { target.removeEventListener('focus', syncSoon); target.removeEventListener('blur', syncSoon); }
  };
}
