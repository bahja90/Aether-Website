import { startScene } from './scene-preview.js?v=1';

const canvas = document.getElementById('scene-demo-canvas');
if (canvas) {
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  startScene(canvas, {
    layers: [{ kind: 'Snow', intensity: 0.7 }, { kind: 'Fog', intensity: 0.6 }],
    clock: { style: 'Thin', color: 'Sunset', placement: 'Top', size: 1, showsDate: true, showsGreeting: true }
  }, { trail: true, reduced });
}
