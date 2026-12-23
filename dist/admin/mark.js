// Watermarked copies. Draws the Aether Engine mark into a picture at its full size and uploads the result.
// The mark's place and size must stay the same as BurnedInMark in the app (Sources/Aether/Services/BurnedInMark.swift)
// and Packaging/mark-wallpaper.swift there: the app uses them to know whether a display's crop hides the mark.
import { Sha256 } from '/sha256.js';

export const MARK_TEXT = ['Aether Engine', 'Support this art. Choose Support This Art in Aether Engine to remove this watermark.'];
/** Where the mark sits, from the top left. 8% and 10% inside, so a Mac's crop and the Dock don't hide it. */
export function markRect(width, height) {
  const scale = Math.max(1, width / 1600), w = Math.min(width, 360 * scale), h = Math.min(height, 76 * scale);
  return { scale, x: Math.min(width * 0.08, width - w), y: Math.max(0, height * 0.90 - h), width: w, height: h };
}
const load = async (src) => { const img = new Image(); img.src = src; await img.decode(); return img; };

function lines(ctx, text, max) {
  const out = []; let line = '';
  for (const word of text.split(' ')) { const next = line ? `${line} ${word}` : word; if (line && ctx.measureText(next).width > max) { out.push(line); line = word; } else line = next; }
  return line ? [...out, line] : out;
}
export function drawMark(ctx, width, height, icon) {
  const r = markRect(width, height), s = r.scale;
  ctx.save();
  ctx.fillStyle = 'rgba(0,0,0,.64)'; ctx.beginPath(); ctx.roundRect(r.x, r.y, r.width, r.height, 8 * s); ctx.fill();
  ctx.drawImage(icon, r.x + 10 * s, r.y + r.height / 2 - 20 * s, 40 * s, 40 * s);
  ctx.fillStyle = '#fff'; ctx.textBaseline = 'middle'; ctx.font = `500 ${11 * s}px -apple-system, system-ui, sans-serif`;
  const rows = MARK_TEXT.flatMap((t) => lines(ctx, t, r.width - 72 * s)), step = 14 * s, top = r.y + r.height / 2 - (rows.length - 1) * step / 2;
  rows.forEach((row, i) => ctx.fillText(row, r.x + 60 * s, top + i * step, r.width - 72 * s));
  ctx.restore();
}

/** A copy of the picture at `src` with the mark in it: PNG stays PNG, everything else becomes a JPEG. */
export async function markPicture(src, extension) {
  let picture;
  try { picture = await load(src); } catch { throw new Error('This browser can’t open the picture. Make the copy with mark-wallpaper on your Mac and choose the file.'); }
  const icon = await load('/assets/aether-monogram.png'), width = picture.naturalWidth, height = picture.naturalHeight;
  const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
  // Wide colour, so a Display P3 original keeps its colours.
  const ctx = canvas.getContext('2d', { colorSpace: 'display-p3' });
  const png = extension === 'png';
  if (!png) { ctx.fillStyle = '#000'; ctx.fillRect(0, 0, width, height); }
  ctx.drawImage(picture, 0, 0); drawMark(ctx, width, height, icon);
  const blob = await new Promise((done) => canvas.toBlob(done, png ? 'image/png' : 'image/jpeg', 0.95));
  canvas.width = canvas.height = 0;
  if (!blob) throw new Error('The browser ran out of memory while making the copy.');
  return { file: blob, extension: png ? 'png' : 'jpg' };
}

const answer = async (r) => { const data = await r.json().catch(() => ({})); if (!r.ok) throw new Error(data.error || `Request failed (${r.status})`); return data; };
const post = (path, payload) => fetch(path, { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }).then(answer);

/** Uploads a marked file for 'submission/<id>' or 'catalog/<id>'. The server refuses the clean original itself. */
export async function uploadMarked(target, file, extension, progress = () => {}) {
  const sha = new Sha256();
  for (let at = 0; at < file.size; at += 4194304) sha.update(new Uint8Array(await file.slice(at, at + 4194304).arrayBuffer()));
  const about = { byteCount: file.size, sha256: sha.hex(), extension }, base = `/api/admin/marked/${target}`;
  const { uploadId, partSize, parts } = await post(base, about), sent = [];
  for (let n = 1; n <= parts; n++) {
    sent.push(await answer(await fetch(`${base}/part?part=${n}&upload=${encodeURIComponent(uploadId)}`, { method: 'PUT', body: file.slice((n - 1) * partSize, n * partSize) })));
    progress(n / parts);
  }
  return post(`${base}/complete`, { ...about, uploadId, parts: sent });
}
