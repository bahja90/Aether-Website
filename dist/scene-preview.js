// A light browser version of Aether's scene effects, for previews only (the app draws the real
// ones with Metal). Draws particle effects, a clock in the scene's design and, optionally, the
// glowing cursor trail on a transparent canvas laid over a picture or video.
const TAU = Math.PI * 2;
const CLOCK_COLORS = {
  'White': ['#ffffff'], 'Warm White': ['#fff0d6'], 'Dark Ink': ['#14172a'],
  'Aurora': ['#7dc4ff', '#8f5cff', '#e36bff', '#ff9e7a'], 'Sunset': ['#ffc76b', '#ff7361', '#db4d9e'],
  'Ice': ['#ebfcff', '#8cd9ff', '#6b99ff'], 'Gold': ['#ffeda8', '#edb852', '#c78c33']
};
const CLOCK_FONTS = {
  'Thin': '200 {s}px -apple-system, "SF Pro Display", system-ui, sans-serif',
  'Bold Aurora': '800 {s}px -apple-system, "SF Pro Display", system-ui, sans-serif',
  'Rounded': '600 {s}px ui-rounded, "SF Pro Rounded", system-ui, sans-serif',
  'Editorial': '400 {s}px ui-serif, "New York", Georgia, serif'
};
const PLACEMENT = {
  'Top': [0.5, 0], 'Center': [0.5, 0.5], 'Bottom Left': [0, 1], 'Bottom Right': [1, 1], 'Top Left': [0, 0], 'Top Right': [1, 0]
};
const TRAIL = ['#7dc4ff', '#8f5cff', '#e36bff', '#ff9e7a'];

function particles(kind, w, h) {
  const n = { 'Snow': 140, 'Rain': 160, 'Embers': 70, 'Floating Dust': 90, 'Fireflies': 24 }[kind] || 0;
  return Array.from({ length: n }, () => ({ x: Math.random() * w, y: Math.random() * h, z: 0.4 + Math.random() * 0.8, p: Math.random() * TAU }));
}

/**
 * Starts drawing on `canvas` (sized to its CSS box). Returns a function that stops it.
 * scene: { layers: [{kind, intensity, isEnabled}], clock: {style, color, placement, size, showsDate, showsGreeting} }
 */
export function startScene(canvas, scene = {}, { trail = false, reduced = false } = {}) {
  const ctx = canvas.getContext('2d');
  const layers = (scene.layers || []).filter((l) => l && l.isEnabled !== false);
  let w = 0, h = 0, dpr = 1, field = new Map(), points = [], running = true, last = performance.now(), flash = 0;
  const resize = () => {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    w = canvas.clientWidth; h = canvas.clientHeight;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    field = new Map(layers.map((l) => [l.kind, particles(l.kind, w, h)]));
  };
  const onMove = (e) => {
    const r = canvas.getBoundingClientRect();
    points.push({ x: e.clientX - r.left, y: e.clientY - r.top, t: performance.now() });
  };
  resize();
  const observer = new ResizeObserver(resize); observer.observe(canvas);
  if (trail) window.addEventListener('pointermove', onMove, { passive: true });

  function drawLayer(l, dt, t) {
    const k = Math.max(0, Math.min(1, l.intensity ?? 0.6)), list = field.get(l.kind) || [];
    switch (l.kind) {
      case 'Snow':
        ctx.fillStyle = `rgba(248,250,255,${0.55 + 0.4 * k})`;
        for (const p of list) {
          p.y += (18 + 30 * p.z) * dt; p.x += Math.sin(t / 1500 + p.p) * 12 * dt;
          if (p.y > h + 4) { p.y = -4; p.x = Math.random() * w; }
          ctx.beginPath(); ctx.arc(p.x, p.y, 1.1 + 1.6 * p.z, 0, TAU); ctx.fill();
        }
        break;
      case 'Rain':
        ctx.strokeStyle = `rgba(200,215,235,${0.25 + 0.35 * k})`; ctx.lineWidth = 1;
        ctx.beginPath();
        for (const p of list) {
          p.y += (420 + 260 * p.z) * dt; p.x += 40 * dt;
          if (p.y > h) { p.y = -20; p.x = Math.random() * w; }
          ctx.moveTo(p.x, p.y); ctx.lineTo(p.x - 3, p.y - 14 * p.z);
        }
        ctx.stroke();
        break;
      case 'Embers':
        for (const p of list) {
          p.y -= (25 + 35 * p.z) * dt; p.x += Math.sin(t / 900 + p.p) * 10 * dt;
          if (p.y < -4) { p.y = h + 4; p.x = Math.random() * w; }
          ctx.fillStyle = `rgba(255,${120 + 60 * p.z | 0},40,${(0.5 + 0.5 * Math.sin(t / 300 + p.p)) * (0.5 + 0.5 * k)})`;
          ctx.beginPath(); ctx.arc(p.x, p.y, 1.2 + p.z, 0, TAU); ctx.fill();
        }
        break;
      case 'Floating Dust':
        for (const p of list) {
          p.x += Math.sin(t / 4000 + p.p) * 6 * dt; p.y += Math.cos(t / 5000 + p.p) * 4 * dt;
          ctx.fillStyle = `rgba(255,240,210,${(0.3 + 0.5 * Math.sin(t / 700 + p.p * 7)) * k})`;
          ctx.fillRect(p.x, p.y, 1.6, 1.6);
        }
        break;
      case 'Fireflies':
        for (const p of list) {
          p.x += Math.sin(t / 2200 + p.p) * 18 * dt; p.y += Math.cos(t / 1900 + p.p * 2) * 14 * dt;
          const glow = (0.5 + 0.5 * Math.sin(t / 500 + p.p * 5)) * k;
          const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, 9);
          g.addColorStop(0, `rgba(220,255,120,${glow})`); g.addColorStop(1, 'rgba(220,255,120,0)');
          ctx.fillStyle = g; ctx.fillRect(p.x - 9, p.y - 9, 18, 18);
        }
        break;
      case 'Light Rays': {
        ctx.save(); ctx.globalCompositeOperation = 'lighter';
        for (let i = 0; i < 6; i++) {
          const a = 0.35 + i * 0.12 + Math.sin(t / 3000 + i) * 0.02;
          const g = ctx.createLinearGradient(0, 0, Math.cos(a) * w, Math.sin(a) * w);
          g.addColorStop(0, `rgba(255,235,190,${0.10 * k})`); g.addColorStop(1, 'rgba(255,235,190,0)');
          ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(-w * 0.1, -h * 0.2);
          ctx.lineTo(Math.cos(a - 0.03) * w * 1.6, Math.sin(a - 0.03) * w * 1.6); ctx.lineTo(Math.cos(a + 0.03) * w * 1.6, Math.sin(a + 0.03) * w * 1.6); ctx.fill();
        }
        ctx.restore();
        break;
      }
      case 'Fog': {
        const g = ctx.createLinearGradient(0, h * 0.45, 0, h);
        g.addColorStop(0, 'rgba(170,185,195,0)'); g.addColorStop(1, `rgba(170,185,195,${0.28 * k})`);
        ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
        break;
      }
      case 'Lightning':
        if (Math.random() < dt * 0.15) flash = 1;
        if (flash > 0) { ctx.fillStyle = `rgba(190,210,255,${0.35 * flash * k})`; ctx.fillRect(0, 0, w, h); flash -= dt * 4; }
        break;
      case 'Vignette': {
        const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.3, w / 2, h / 2, Math.max(w, h) * 0.75);
        g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, `rgba(0,0,0,${0.55 * k})`);
        ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
        break;
      }
      case 'Sound Visualiser': {
        // The app moves these bars with music from the microphone; here they move with made-up sound.
        const bars = 56, bw = w / bars;
        for (let i = 0; i < bars; i++) {
          const level = 0.35 + 0.3 * Math.sin(t / 470 + i * 0.9) * Math.sin(t / 830 + i * 0.37);
          const bh = h * level * (0.12 + 0.22 * k);
          const g = ctx.createLinearGradient(0, h, 0, h - bh);
          g.addColorStop(0, 'rgba(143,117,255,0.85)'); g.addColorStop(1, 'rgba(255,158,122,0.85)');
          ctx.fillStyle = g; ctx.fillRect(i * bw + bw * 0.2, h - bh, bw * 0.6, bh);
        }
        break;
      }
      default: break; // Ripple, shimmer, sway, pulse and bloom move the picture itself (app only).
    }
  }

  function drawClock(c, now) {
    const size = Math.max(14, h * 0.105 * Math.min(2, Math.max(0.5, c.size || 1)));
    const lines = [];
    if (c.showsGreeting) {
      const hr = now.getHours();
      lines.push({ text: hr >= 5 && hr < 12 ? 'Good morning' : hr < 17 && hr >= 12 ? 'Good afternoon' : hr >= 17 && hr < 22 ? 'Good evening' : 'Good night', size: size * 0.24, main: false });
    }
    lines.push({ text: now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }), size, main: true });
    if (c.showsDate !== false) lines.push({ text: now.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' }), size: size * 0.2, main: false });
    const font = CLOCK_FONTS[c.style] || CLOCK_FONTS.Thin;
    const [ax, ay] = PLACEMENT[c.placement] || PLACEMENT.Top;
    let blockH = 0, blockW = 0;
    for (const l of lines) { ctx.font = (l.main ? font : CLOCK_FONTS.Thin.replace('200', '500')).replace('{s}', l.size); blockW = Math.max(blockW, ctx.measureText(l.text).width); blockH += l.size * 1.15; }
    const mx = w * 0.05, top = h * 0.08, bottom = h * 0.08;
    const x0 = mx + ax * Math.max(0, w - 2 * mx - blockW), y0 = top + ay * Math.max(0, h - top - bottom - blockH);
    const colors = CLOCK_COLORS[c.color] || (c.style === 'Bold Aurora' ? CLOCK_COLORS.Aurora : CLOCK_COLORS.White);
    let fill = colors[0];
    if (colors.length > 1) { const g = ctx.createLinearGradient(x0, y0, x0 + blockW, y0 + blockH); colors.forEach((col, i) => g.addColorStop(i / (colors.length - 1), col)); fill = g; }
    ctx.textAlign = ax === 0 ? 'left' : ax === 1 ? 'right' : 'center';
    const tx = ax === 0 ? x0 : ax === 1 ? x0 + blockW : x0 + blockW / 2;
    let y = y0;
    ctx.shadowColor = c.color === 'Dark Ink' ? 'rgba(255,255,255,0.5)' : 'rgba(0,0,0,0.45)'; ctx.shadowBlur = size * 0.12;
    for (const l of lines) {
      ctx.font = (l.main ? font : CLOCK_FONTS.Thin.replace('200', '500')).replace('{s}', l.size);
      ctx.fillStyle = fill; ctx.globalAlpha = l.main ? 0.96 : 0.82;
      y += l.size; ctx.fillText(l.text, tx, y - l.size * 0.15); y += l.size * 0.15;
    }
    ctx.globalAlpha = 1; ctx.shadowBlur = 0;
  }

  function drawTrail(now) {
    points = points.filter((p) => now - p.t < 700);
    if (points.length < 2) return;
    ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i], age = (now - b.t) / 700;
      ctx.strokeStyle = TRAIL[Math.min(3, Math.floor(age * 4))]; ctx.globalAlpha = Math.pow(1 - age, 1.6) * 0.8;
      ctx.lineWidth = 6 * (1 - age) + 1; ctx.shadowColor = ctx.strokeStyle; ctx.shadowBlur = 12;
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    }
    ctx.restore();
  }

  function frame(now) {
    if (!running) return;
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
    if (!reduced) for (const l of layers) drawLayer(l, dt, now);
    if (scene.clock) drawClock(scene.clock, new Date());
    if (trail && !reduced) drawTrail(now);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  return () => { running = false; observer.disconnect(); window.removeEventListener('pointermove', onMove); };
}
