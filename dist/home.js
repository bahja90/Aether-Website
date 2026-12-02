// Aether homepage: one procedural "ribbon" scene (from the monogram) drawn into device screens.
// No libraries, no network. Animations stop off-screen and respect Reduce Motion.
(() => {
  'use strict';
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const finePointer = matchMedia('(pointer: fine)').matches;
  const DPR = Math.min(2, window.devicePixelRatio || 1);
  const RIBBON = ['#7CC4FF', '#9AA6FF', '#8E5BFF', '#E26BFF', '#FF9E7A'];

  // ---------- shared scene ----------
  // Stars are generated once from a fixed seed so slices across screens line up.
  const stars = (() => { let s = 7; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
    return Array.from({ length: 140 }, () => ({ x: r(), y: r() * .75, r: r() * 1.3 + .2, a: r() * .6 + .2, p: r() * 6.28 })); })();

  /** Paints the scene so that unit square (0..1) maps to rect (x,y,w,h). `pull` bends ribbons toward a point in scene units. */
  function paintScene(ctx, x, y, w, h, t, pull, options = {}) {
    const sky = ctx.createLinearGradient(0, y, 0, y + h);
    sky.addColorStop(0, '#0B0A22'); sky.addColorStop(.55, '#1A1648'); sky.addColorStop(1, '#2C1D63');
    ctx.fillStyle = sky; ctx.fillRect(x, y, w, h);
    for (const s of stars) {
      ctx.globalAlpha = s.a * (.65 + .35 * Math.sin(t * 1.3 + s.p));
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(x + s.x * w, y + s.y * h, s.r * Math.max(1, w / 900) * DPR * .6, 0, 6.283); ctx.fill();
    }
    ctx.globalAlpha = 1;
    if (options.orb) { // a fixed landmark so spanned slices are easy to follow
      const ox = x + .58 * w, oy = y + .42 * h, or = .2 * Math.min(w, h * 1.6);
      const g = ctx.createRadialGradient(ox - or * .3, oy - or * .35, or * .1, ox, oy, or);
      g.addColorStop(0, '#FFE1D2'); g.addColorStop(.35, '#FF9E7A'); g.addColorStop(.75, '#E26BFF'); g.addColorStop(1, '#8E5BFF00');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(ox, oy, or, 0, 6.283); ctx.fill();
    }
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    const bands = 5;
    for (let b = 0; b < bands; b++) {
      const base = .5 + (b - 2) * .085, amp = .11 + b * .012, speed = .22 + b * .05, phase = b * 1.7;
      const grad = ctx.createLinearGradient(x, 0, x + w, 0);
      RIBBON.forEach((c, i) => grad.addColorStop(i / (RIBBON.length - 1), c));
      for (const [thick, alpha] of [[.07, .10], [.022, .55]]) {
        ctx.beginPath();
        const steps = 90, top = [], bottom = [];
        for (let i = 0; i <= steps; i++) {
          const u = i / steps;
          let v = base + amp * Math.sin(u * 5.2 + t * speed + phase) + .04 * Math.sin(u * 13 - t * speed * 1.7 + b);
          if (pull) { const d = u - pull.x; v += (pull.y - v) * .55 * Math.exp(-(d * d) / .02) * pull.k; }
          const th = thick * (.55 + .45 * Math.sin(u * 3.1 + t * .4 + b)) * (1 + b * .15);
          top.push([x + u * w, y + (v - th) * h]); bottom.push([x + u * w, y + (v + th) * h]);
        }
        ctx.moveTo(...top[0]); for (const p of top) ctx.lineTo(...p);
        for (let i = bottom.length - 1; i >= 0; i--) ctx.lineTo(...bottom[i]);
        ctx.closePath(); ctx.globalAlpha = alpha; ctx.fillStyle = grad; ctx.fill();
      }
    }
    ctx.restore(); ctx.globalAlpha = 1;
    if (options.dim) { ctx.fillStyle = `rgba(14,12,36,${options.dim})`; ctx.fillRect(x, y, w, h); }
  }

  // ---------- device drawings (illustrations, not product photos) ----------
  const rr = (ctx, x, y, w, h, r) => { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); };
  function metal(ctx, y0, y1, light = '#D9DCF2', dark = '#8F93B3') { const g = ctx.createLinearGradient(0, y0, 0, y1); g.addColorStop(0, light); g.addColorStop(1, dark); return g; }

  /** Draws a device around screen rect s = {x,y,w,h}; kind: laptop | imac | display | xdr. */
  function drawDevice(ctx, kind, s) {
    const u = s.w / 100;
    ctx.save();
    if (kind === 'frame') { // plain bezel, as in macOS Displays settings
      rr(ctx, s.x - 1.4 * u, s.y - 1.4 * u, s.w + 2.8 * u, s.h + 2.8 * u, 1.6 * u); ctx.fillStyle = '#121120'; ctx.fill();
      ctx.strokeStyle = '#ffffff33'; ctx.lineWidth = Math.max(1, .25 * u); ctx.stroke();
    } else if (kind === 'laptop') {
      rr(ctx, s.x - 2.2 * u, s.y - 2.2 * u, s.w + 4.4 * u, s.h + 4.4 * u, 3 * u); ctx.fillStyle = '#16151F'; ctx.fill();
      ctx.fillStyle = metal(ctx, s.y + s.h + 2.2 * u, s.y + s.h + 6 * u);
      ctx.beginPath(); const by = s.y + s.h + 2.2 * u;
      ctx.moveTo(s.x - 10 * u, by); ctx.lineTo(s.x + s.w + 10 * u, by); ctx.lineTo(s.x + s.w + 8 * u, by + 3.4 * u);
      ctx.lineTo(s.x - 8 * u, by + 3.4 * u); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#6E7194'; rr(ctx, s.x + s.w * .42, by, s.w * .16, 1 * u, .6 * u); ctx.fill();
    } else if (kind === 'imac') {
      rr(ctx, s.x - 1.6 * u, s.y - 1.6 * u, s.w + 3.2 * u, s.h + 3.2 * u, 2.2 * u); ctx.fillStyle = '#EDEEFA'; ctx.fill();
      const chinY = s.y + s.h + 1.6 * u;
      ctx.fillStyle = metal(ctx, chinY, chinY + 12 * u, '#B9C0FF', '#8E8FE8');
      rr(ctx, s.x - 1.6 * u, chinY - 1 * u, s.w + 3.2 * u, 12 * u, [0, 0, 2.2 * u, 2.2 * u]); ctx.fill();
      ctx.fillStyle = metal(ctx, chinY + 11 * u, chinY + 26 * u, '#A6ACF0', '#7D80D0');
      ctx.beginPath(); const cx = s.x + s.w / 2;
      ctx.moveTo(cx - 9 * u, chinY + 11 * u); ctx.lineTo(cx + 9 * u, chinY + 11 * u); ctx.lineTo(cx + 11 * u, chinY + 26 * u); ctx.lineTo(cx - 11 * u, chinY + 26 * u); ctx.fill();
      rr(ctx, cx - 14 * u, chinY + 25.5 * u, 28 * u, 1.6 * u, .8 * u); ctx.fill();
    } else {
      const xdr = kind === 'xdr';
      rr(ctx, s.x - 1.8 * u, s.y - 1.8 * u, s.w + 3.6 * u, s.h + 3.6 * u, 1.6 * u); ctx.fillStyle = xdr ? '#1D1C26' : '#111018'; ctx.fill();
      if (xdr) { // lattice back hint on the frame edge
        ctx.strokeStyle = '#3A3950'; ctx.lineWidth = .3 * u; rr(ctx, s.x - 1.2 * u, s.y - 1.2 * u, s.w + 2.4 * u, s.h + 2.4 * u, 1.2 * u); ctx.stroke();
      }
      const cx = s.x + s.w / 2, base = s.y + s.h + 1.8 * u;
      ctx.fillStyle = metal(ctx, base, base + 22 * u);
      rr(ctx, cx - 5 * u, base, 10 * u, 20 * u, 1 * u); ctx.fill();
      rr(ctx, cx - 16 * u, base + 19.5 * u, 32 * u, 2 * u, 1 * u); ctx.fill();
    }
    ctx.restore();
  }
  function glass(ctx, s) {
    const g = ctx.createLinearGradient(s.x, s.y, s.x + s.w * .6, s.y + s.h);
    g.addColorStop(0, 'rgba(255,255,255,.10)'); g.addColorStop(.45, 'rgba(255,255,255,0)');
    ctx.fillStyle = g; ctx.fillRect(s.x, s.y, s.w, s.h);
  }

  // ---------- canvas helper: size, visibility, frame loop ----------
  function stage(canvas, draw) {
    const ctx = canvas.getContext('2d');
    let visible = true, raf = 0, start = performance.now();
    const size = () => {
      const r = canvas.getBoundingClientRect();
      canvas.width = Math.max(1, Math.round(r.width * DPR)); canvas.height = Math.max(1, Math.round(r.height * DPR));
      // Always paint one frame right away, so the stage is never empty before animation starts.
      draw(ctx, canvas.width, canvas.height, reduce ? 12 : (performance.now() - start) / 1000);
    };
    const loop = (now) => {
      raf = 0;
      if (!visible || document.hidden) return;
      draw(ctx, canvas.width, canvas.height, (now - start) / 1000);
      raf = requestAnimationFrame(loop);
    };
    const kick = () => { if (!reduce && !raf && visible && !document.hidden) raf = requestAnimationFrame(loop); };
    new ResizeObserver(() => { size(); kick(); }).observe(canvas);
    new IntersectionObserver(([e]) => { visible = e.isIntersecting; kick(); }, { rootMargin: '100px' }).observe(canvas);
    document.addEventListener('visibilitychange', kick);
    size(); kick();
    return { redraw: () => reduce ? draw(ctx, canvas.width, canvas.height, 12) : kick() };
  }

  // ---------- hero: one scene across three devices ----------
  const lineup = document.getElementById('lineup');
  if (lineup) {
    // Layout in design units (1000 × 380); screens only — bodies are drawn around them.
    const L = { laptop: { x: 60, y: 168, w: 236, h: 153 }, imac: { x: 330, y: 30, w: 340, h: 191 }, display: { x: 708, y: 98, w: 236, h: 133 } };
    const target = { x: .5, y: .5, k: 0 }, pull = { x: .5, y: .5, k: 0 };
    let tilt = { x: 0, y: 0 };
    const figure = lineup.parentElement;
    if (finePointer && !reduce) {
      figure.addEventListener('pointermove', (e) => {
        const r = lineup.getBoundingClientRect();
        const px = (e.clientX - r.left) / r.width, py = (e.clientY - r.top) / r.height;
        target.x = Math.min(1, Math.max(0, (px * 1000 - 60) / 884)); target.y = Math.min(1, Math.max(0, (py * 380 - 30) / 291)); target.k = 1;
        tilt = { x: (px - .5) * 2, y: (py - .5) * 2 };
      });
      figure.addEventListener('pointerleave', () => { target.k = 0; tilt = { x: 0, y: 0 }; });
    }
    let shownTilt = { x: 0, y: 0 };
    stage(lineup, (ctx, W, H, t) => {
      pull.x += (target.x - pull.x) * .08; pull.y += (target.y - pull.y) * .08; pull.k += (target.k - pull.k) * .05;
      shownTilt.x += (tilt.x - shownTilt.x) * .06; shownTilt.y += (tilt.y - shownTilt.y) * .06;
      lineup.style.transform = `perspective(1400px) rotateY(${shownTilt.x * 5}deg) rotateX(${-shownTilt.y * 3}deg)`;
      ctx.clearRect(0, 0, W, H);
      const s = Math.min(W / 1000, H / 380), ox = (W - 1000 * s) / 2, oy = (H - 380 * s) / 2;
      const map = (r) => ({ x: ox + r.x * s, y: oy + r.y * s, w: r.w * s, h: r.h * s });
      const screens = { laptop: map(L.laptop), imac: map(L.imac), display: map(L.display) };
      // soft floor reflection
      ctx.save(); ctx.translate(W / 2, oy + 352 * s); ctx.scale(1, .16);
      const floor = ctx.createRadialGradient(0, 0, 0, 0, 0, 560 * s);
      floor.addColorStop(0, 'rgba(142,91,255,.45)'); floor.addColorStop(.6, 'rgba(226,107,255,.10)'); floor.addColorStop(1, 'rgba(142,91,255,0)');
      ctx.fillStyle = floor; ctx.beginPath(); ctx.arc(0, 0, 560 * s, 0, 6.283); ctx.fill(); ctx.restore();
      drawDevice(ctx, 'laptop', screens.laptop); drawDevice(ctx, 'imac', screens.imac); drawDevice(ctx, 'display', screens.display);
      const scene = { x: ox + 60 * s, y: oy + 30 * s, w: 884 * s, h: 291 * s };
      for (const sc of Object.values(screens)) {
        ctx.save(); rr(ctx, sc.x, sc.y, sc.w, sc.h, 1.2 * s); ctx.clip();
        paintScene(ctx, scene.x, scene.y, scene.w, scene.h, t, pull.k > .01 ? pull : null);
        glass(ctx, sc); ctx.restore();
      }
      // laptop notch
      const lp = screens.laptop; ctx.fillStyle = '#16151F'; rr(ctx, lp.x + lp.w * .44, lp.y - .5, lp.w * .12, 2.6 * s, 1.2 * s); ctx.fill();
    });
  }

  // ---------- every Mac: one frame that morphs between devices ----------
  const DEVICES = {
    air13: { name: 'MacBook Air 13″', res: '2560 × 1664', kind: 'laptop', diag: 13.6, aspect: 2560 / 1664 },
    pro14: { name: 'MacBook Pro 14″', res: '3024 × 1964', kind: 'laptop', diag: 14.2, aspect: 3024 / 1964 },
    pro16: { name: 'MacBook Pro 16″', res: '3456 × 2234', kind: 'laptop', diag: 16.2, aspect: 3456 / 2234 },
    imac24: { name: 'iMac 24″', res: '4480 × 2520', kind: 'imac', diag: 23.5, aspect: 4480 / 2520 },
    studio: { name: 'Studio Display', res: '5120 × 2880', kind: 'display', diag: 27, aspect: 5120 / 2880 },
    xdr: { name: 'Pro Display XDR', res: '6016 × 3384', kind: 'xdr', diag: 32, aspect: 6016 / 3384 },
  };
  const morph = document.getElementById('morph');
  if (morph) {
    let current = DEVICES.air13, shown = { diag: current.diag, aspect: current.aspect };
    const morphStage = stage(morph, (ctx, W, H, t) => {
      shown.diag += (current.diag - shown.diag) * (reduce ? 1 : .09);
      shown.aspect += (current.aspect - shown.aspect) * (reduce ? 1 : .09);
      ctx.clearRect(0, 0, W, H);
      // Sizes grow from MacBook Air to Pro Display XDR; stands and bases need ~22% extra height.
      const grow = .55 + .45 * (shown.diag - 13.6) / (32 - 13.6);
      const width = Math.min(W * .92, H * .74 * shown.aspect) * grow;
      const s = { w: width, h: width / shown.aspect }; s.x = (W - s.w) / 2; s.y = (H - s.h * 1.25) / 2;
      drawDevice(ctx, current.kind, s);
      ctx.save(); rr(ctx, s.x, s.y, s.w, s.h, 4); ctx.clip();
      paintScene(ctx, s.x, s.y, s.w, s.h, t, null); glass(ctx, s); ctx.restore();
    });
    document.querySelectorAll('[data-device]').forEach((button) => {
      button.addEventListener('click', () => {
        current = DEVICES[button.dataset.device];
        document.querySelectorAll('[data-device]').forEach((b) => b.setAttribute('aria-checked', String(b === button)));
        document.querySelector('[data-spec-name]').textContent = current.name;
        document.querySelector('[data-spec-res]').textContent = current.res;
        morphStage.redraw();
      });
    });
    // Arrow keys move through the radio group, as macOS radio groups do.
    document.querySelector('.device-picker')?.addEventListener('keydown', (e) => {
      if (!['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].includes(e.key)) return;
      const items = [...document.querySelectorAll('[data-device]')], i = items.findIndex((b) => b.getAttribute('aria-checked') === 'true');
      const next = items[(i + (e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : items.length - 1)) % items.length];
      next.focus(); next.click(); e.preventDefault();
    });
  }

  // ---------- span: drag displays, the picture re-slices like Aether's Span Across Displays ----------
  const spanCanvas = document.getElementById('span'), board = document.querySelector('[data-arrangement]');
  if (spanCanvas && board) {
    const tiles = [...board.querySelectorAll('.screen-tile')];
    const rect = (el) => ['--x', '--y', '--w', '--h'].map((k) => parseFloat(el.style.getPropertyValue(k)) / 100);
    const spanStage = stage(spanCanvas, (ctx, W, H, t) => {
      ctx.clearRect(0, 0, W, H);
      const rs = tiles.map(rect);
      const minX = Math.min(...rs.map((r) => r[0])), minY = Math.min(...rs.map((r) => r[1]));
      const maxX = Math.max(...rs.map((r) => r[0] + r[2])), maxY = Math.max(...rs.map((r) => r[1] + r[3]));
      const s = Math.min(W * .9 / (maxX - minX), H * .62 / (maxY - minY)), ox = (W - (maxX - minX) * s) / 2, oy = H * .1;
      const screens = rs.map(([x, y, w, h]) => ({ x: ox + (x - minX) * s, y: oy + (y - minY) * s, w: w * s, h: h * s }));
      screens.forEach((sc) => drawDevice(ctx, 'frame', sc));
      const scene = { x: ox, y: oy, w: (maxX - minX) * s, h: (maxY - minY) * s };
      // Aether fills the bounding box with the image (aspect fill), so each display shows its own slice.
      const fill = Math.max(scene.w / 16, scene.h / 9);
      const image = { w: 16 * fill, h: 9 * fill }; image.x = scene.x + (scene.w - image.w) / 2; image.y = scene.y + (scene.h - image.h) / 2;
      for (const sc of screens) {
        ctx.save(); rr(ctx, sc.x, sc.y, sc.w, sc.h, 3); ctx.clip();
        paintScene(ctx, image.x, image.y, image.w, image.h, t * .6, null, { orb: true }); glass(ctx, sc); ctx.restore();
      }
    });
    const overlaps = (a, b) => a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3];
    const move = (tile, dx, dy) => {
      const [x, y, w, h] = rect(tile);
      const nx = Math.min(1 - w, Math.max(0, x + dx)), ny = Math.min(1 - h, Math.max(0, y + dy));
      const others = tiles.filter((o) => o !== tile).map(rect);
      if (others.some((o) => overlaps([nx, ny, w, h], o))) return false; // macOS keeps displays from overlapping
      tile.style.setProperty('--x', `${nx * 100}%`); tile.style.setProperty('--y', `${ny * 100}%`);
      spanStage.redraw(); return true;
    };
    tiles.forEach((tile) => {
      let last = null;
      tile.addEventListener('pointerdown', (e) => { last = [e.clientX, e.clientY]; tile.setPointerCapture(e.pointerId); tile.classList.add('dragging'); });
      tile.addEventListener('pointermove', (e) => {
        if (!last) return;
        const b = board.getBoundingClientRect();
        if (move(tile, (e.clientX - last[0]) / b.width, (e.clientY - last[1]) / b.height)) last = [e.clientX, e.clientY];
      });
      const end = () => { last = null; tile.classList.remove('dragging'); };
      tile.addEventListener('pointerup', end); tile.addEventListener('pointercancel', end);
      tile.addEventListener('keydown', (e) => {
        const step = e.shiftKey ? .08 : .02;
        const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
        if (d) { move(tile, ...d); e.preventDefault(); }
      });
    });
  }

  // ---------- pause: what makes Aether stop by itself ----------
  const pauseCanvas = document.getElementById('pause');
  if (pauseCanvas) {
    const state = document.querySelector('[data-state]');
    let paused = false, frozenAt = 0, offset = 0, dim = 0;
    stage(pauseCanvas, (ctx, W, H, t) => {
      if (paused && !frozenAt) frozenAt = t;
      if (!paused && frozenAt) { offset += t - frozenAt; frozenAt = 0; }
      dim += ((paused ? .35 : 0) - dim) * .08;
      paintScene(ctx, 0, 0, W, H, paused ? frozenAt - offset : t - offset, null, { dim });
    });
    const buttons = [...document.querySelectorAll('[data-pause]')];
    buttons.forEach((button) => button.addEventListener('click', () => {
      button.setAttribute('aria-pressed', String(button.getAttribute('aria-pressed') !== 'true'));
      const active = buttons.find((b) => b.getAttribute('aria-pressed') === 'true');
      paused = Boolean(active);
      state.textContent = active ? active.dataset.pause : 'Playing';
      state.classList.toggle('paused', paused);
    }));
  }

  // ---------- pointer glow and magnetic buttons ----------
  if (finePointer && !reduce) {
    const glow = document.querySelector('.glow');
    let gx = -999, gy = -999, tx = -999, ty = -999, running = false;
    const step = () => {
      gx += (tx - gx) * .14; gy += (ty - gy) * .14;
      glow.style.setProperty('--gx', `${gx}px`); glow.style.setProperty('--gy', `${gy}px`);
      running = Math.abs(tx - gx) + Math.abs(ty - gy) > .5; if (running) requestAnimationFrame(step);
    };
    addEventListener('pointermove', (e) => {
      tx = e.clientX; ty = e.clientY; document.body.classList.add('pointer');
      if (!running) { running = true; requestAnimationFrame(step); }
      for (const b of document.querySelectorAll('.magnetic')) {
        const r = b.getBoundingClientRect(), dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
        const near = Math.hypot(dx, dy) < Math.max(r.width, 120);
        b.style.setProperty('--pull-x', `${near ? Math.max(-10, Math.min(10, dx * .18)) : 0}px`);
        b.style.setProperty('--pull-y', `${near ? Math.max(-8, Math.min(8, dy * .25)) : 0}px`);
      }
    }, { passive: true });
    document.addEventListener('pointerleave', () => document.body.classList.remove('pointer'));
  }
})();
