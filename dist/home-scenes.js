// Homepage Living Scenes demo: the same browser preview as the Scenes guide, with controls.
import { startScene } from './scene-preview.js?v=2';

const canvas = document.getElementById('scene-live');
if (canvas) {
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const effects = [...document.querySelectorAll('[data-effect]')];
  const clocks = [...document.querySelectorAll('[data-clock]')];
  let stop = null;
  let visible = false;

  const scene = () => {
    const layers = effects.filter((b) => b.getAttribute('aria-pressed') === 'true')
      .map((b) => ({ kind: b.dataset.effect, intensity: 0.7 }));
    const chosen = clocks.find((b) => b.getAttribute('aria-checked') === 'true');
    const clock = chosen && chosen.dataset.clock
      ? { style: chosen.dataset.clock, color: chosen.dataset.color, placement: 'Top', size: 0.9, showsDate: true, showsGreeting: true }
      : null;
    return { layers, clock };
  };
  const restart = () => {
    stop?.(); stop = null;
    if (visible) stop = startScene(canvas, scene(), { trail: true, reduced });
  };

  effects.forEach((b) => b.addEventListener('click', () => {
    b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true'));
    restart();
  }));
  clocks.forEach((b) => b.addEventListener('click', () => {
    clocks.forEach((c) => c.setAttribute('aria-checked', String(c === b)));
    restart();
  }));
  // Radio group: arrow keys move the choice.
  clocks.forEach((b, i) => b.addEventListener('keydown', (e) => {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = clocks[(i + step + clocks.length) % clocks.length];
    next.focus(); next.click();
  }));

  // Only draw while the demo is on screen.
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    restart();
  }, { rootMargin: '100px' }).observe(canvas);
}
