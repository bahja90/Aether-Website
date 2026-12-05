// Focus point picker, shared by the submit page and the Observatory (Aether 0.64.3).
// The point is where the subject sits, from the top-left, 0…1 on each axis. The app uses it the
// same way CSS object-position does, so the small previews below show exactly how the app crops.
const STEP = 0.02, BIG_STEP = 0.1;
const round = (v) => Math.round(v * 1000) / 1000;
const clamp = (v) => Math.min(1, Math.max(0, v));
const percent = (v) => `${Math.round(v * 100)}%`;
export const CENTRE = Object.freeze({ x: 0.5, y: 0.5 });

/**
 * Draws the picture with a movable dot and two crop previews (21:9 and 9:16).
 * @param {HTMLElement} host  Element to fill.
 * @param {{src:string, point?:{x:number,y:number}|null, disabled?:boolean, onChange?:(p:{x:number,y:number}|null)=>void}} options
 *   `point` null means "not marked" (the app uses the centre). onChange gets null after Reset.
 */
export function focusPicker(host, { src, point = null, disabled = false, onChange } = {}) {
  let current = point ? { x: clamp(point.x), y: clamp(point.y) } : null;
  const make = (tag, className, props = {}) => Object.assign(document.createElement(tag), { className, ...props });

  const frame = make('div', 'focus-frame');
  const picture = make('img', 'focus-picture', { src, alt: '', draggable: false });
  const dot = make('button', 'focus-dot', { type: 'button', disabled });
  frame.append(picture, dot);

  const crop = (ratio, name) => {
    const box = make('div', `focus-crop ${ratio}`);
    const img = make('img', '', { src, alt: '', draggable: false });
    box.append(img);
    const figure = make('figure', 'focus-crop-figure');
    figure.append(box, make('figcaption', '', { textContent: name }));
    return { figure, img };
  };
  const wide = crop('wide', 'Ultrawide 21:9'), tall = crop('tall', 'Portrait 9:16');
  const crops = make('div', 'focus-crops');
  crops.append(wide.figure, tall.figure);

  const reset = make('button', 'focus-reset', { type: 'button', textContent: 'Reset to centre', disabled });
  const readout = make('p', 'focus-readout', { role: 'status' });
  const foot = make('div', 'focus-foot');
  foot.append(readout, reset);

  host.replaceChildren(frame, crops, foot);
  host.classList.add('focus-picker');

  function draw() {
    const p = current || CENTRE;
    dot.style.left = percent(p.x); dot.style.top = percent(p.y);
    for (const img of [wide.img, tall.img]) img.style.objectPosition = `${p.x * 100}% ${p.y * 100}%`;
    dot.classList.toggle('unset', !current);
    const where = `${percent(p.x)} from the left, ${percent(p.y)} from the top`;
    dot.setAttribute('aria-label', current ? `Subject: ${where}. Use the arrow keys to move it.` : 'Subject: not marked, the centre is used. Use the arrow keys to move it.');
    readout.textContent = current ? `Subject at ${where}.` : 'Not marked: wide and tall screens keep the centre.';
    reset.hidden = !current;
  }
  function set(p, notify = true) {
    current = p ? { x: round(clamp(p.x)), y: round(clamp(p.y)) } : null;
    draw();
    if (notify) onChange?.(current);
  }
  const fromPointer = (e) => {
    const r = picture.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  };

  if (!disabled) {
    frame.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const p = fromPointer(e); if (!p) return;
      e.preventDefault(); frame.setPointerCapture(e.pointerId); frame.classList.add('dragging');
      set(p); dot.focus({ preventScroll: true });
    });
    frame.addEventListener('pointermove', (e) => { if (frame.hasPointerCapture(e.pointerId)) { const p = fromPointer(e); if (p) set(p); } });
    const end = (e) => { if (frame.hasPointerCapture(e.pointerId)) frame.releasePointerCapture(e.pointerId); frame.classList.remove('dragging'); };
    frame.addEventListener('pointerup', end); frame.addEventListener('pointercancel', end);
    dot.addEventListener('keydown', (e) => {
      const step = e.shiftKey ? BIG_STEP : STEP, p = current || CENTRE;
      const moves = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
      if (moves[e.key]) { e.preventDefault(); set({ x: p.x + moves[e.key][0], y: p.y + moves[e.key][1] }); }
      else if (e.key === 'Home' || e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); set(null); }
    });
    reset.addEventListener('click', () => { set(null); dot.focus(); });
  }
  draw();
  return { get: () => current, set: (p) => set(p, false) };
}

/** Same rules as the server: null, or both values finite numbers from 0 to 1. */
export function validFocus(p) {
  return p === null || (p && typeof p === 'object' && [p.x, p.y].every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1));
}
