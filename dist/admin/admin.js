// Aether Observatory. One script, five views, hash-routed. Values from the API are always set as text.
{
const $ = (s, root = document) => root.querySelector(s);
let stopScene = null;
const $$ = (s, root = document) => [...root.querySelectorAll(s)];
const el = (tag, props = {}, ...kids) => {
  const { dataset, style, ...rest } = props;
  const n = Object.assign(document.createElement(tag), rest);
  if (dataset) Object.assign(n.dataset, dataset);
  if (style) Object.assign(n.style, style);
  n.append(...kids.filter((k) => k !== null && k !== undefined && k !== false));
  return n;
};
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const DPR = Math.min(2, devicePixelRatio || 1);
const RIBBON = ['#7CC4FF', '#9AA6FF', '#8E5BFF', '#E26BFF', '#FF9E7A'];

let overview = null, subs = null, queueStatus = 'pending', currentId = null, refusing = null;
let libKind = '';
let focusDraft = null; // the reviewer's subject position for the selected submission (null = centre)
const focusModule = () => import('/focus-picker.js?v=1');

async function api(path, method = 'GET', payload) {
  const r = await fetch(path, { method, cache: 'no-store', headers: payload ? { 'Content-Type': 'application/json' } : {}, body: payload ? JSON.stringify(payload) : undefined });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || (r.status === 403 ? 'Sign in with your authorized Cloudflare Access account.' : `Request failed (${r.status})`));
  return data;
}
const toast = (text, bad = false) => { const t = el('div', { className: `toast${bad ? ' bad' : ''}`, textContent: text }); $('#toasts').append(t); setTimeout(() => t.remove(), 4200); };
const showError = (text) => { $('#error').hidden = !text; $('#error').textContent = text || ''; };

// ---------- routing ----------
const VIEWS = ['today', 'review', 'library', 'audience', 'artists', 'reports'];
function route() {
  const view = VIEWS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'today';
  for (const v of $$('.view')) v.hidden = v.dataset.view !== view;
  for (const a of $$('.views a')) a.toggleAttribute('aria-current', a.dataset.view === view), a.dataset.view === view && a.setAttribute('aria-current', 'page');
  if (view === 'today' || view === 'audience') requestAnimationFrame(drawCharts);
}
addEventListener('hashchange', route);

// ---------- ribbon chart (activity as a flowing band of light) ----------
function ribbonChart(canvas, points, { labels = false, onHover } = {}) {
  const r = canvas.getBoundingClientRect(); if (!r.width) return;
  canvas.width = r.width * DPR; canvas.height = r.height * DPR;
  const ctx = canvas.getContext('2d'), W = canvas.width, H = canvas.height, pad = 24 * DPR;
  ctx.clearRect(0, 0, W, H);
  if (!points.length) { ctx.fillStyle = '#A4A6CB'; ctx.font = `${14 * DPR}px Bricolage, system-ui`; ctx.fillText('No opted-in activity recorded yet.', pad, H / 2); return; }
  const max = Math.max(1, ...points.map((p) => p.value));
  const xy = points.map((p, i) => [pad + (W - 2 * pad) * (points.length === 1 ? .5 : i / (points.length - 1)), H - pad - (H - 2.4 * pad) * p.value / max]);
  const grad = ctx.createLinearGradient(pad, 0, W - pad, 0); RIBBON.forEach((c, i) => grad.addColorStop(i / 4, c));
  const curve = () => { ctx.moveTo(...xy[0]); for (let i = 1; i < xy.length; i++) { const [x0, y0] = xy[i - 1], [x1, y1] = xy[i], mx = (x0 + x1) / 2; ctx.bezierCurveTo(mx, y0, mx, y1, x1, y1); } };
  // glow band
  ctx.save(); ctx.globalCompositeOperation = 'lighter';
  for (const [w, a] of [[26, .07], [12, .16], [3.2, .95]]) { ctx.beginPath(); curve(); ctx.strokeStyle = grad; ctx.globalAlpha = a; ctx.lineWidth = w * DPR; ctx.lineCap = 'round'; ctx.stroke(); }
  ctx.restore();
  // soft fill to the horizon
  ctx.beginPath(); curve(); ctx.lineTo(xy.at(-1)[0], H - pad); ctx.lineTo(xy[0][0], H - pad); ctx.closePath();
  const fill = ctx.createLinearGradient(0, pad, 0, H - pad); fill.addColorStop(0, '#8E5BFF40'); fill.addColorStop(1, '#8E5BFF00'); ctx.fillStyle = fill; ctx.fill();
  // today's point
  const [lx, ly] = xy.at(-1); ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(lx, ly, 4.5 * DPR, 0, 6.283); ctx.fill();
  ctx.fillStyle = '#A4A6CB'; ctx.font = `${12 * DPR}px Bricolage, system-ui`;
  if (labels) for (let i = 0; i < points.length; i += Math.ceil(points.length / 8)) ctx.fillText(points[i].label, xy[i][0] - 14 * DPR, H - 6 * DPR);
  canvas.onpointermove = (e) => {
    const x = (e.clientX - r.left) * DPR; let best = 0;
    xy.forEach((p, i) => { if (Math.abs(p[0] - x) < Math.abs(xy[best][0] - x)) best = i; });
    onHover?.(points[best]);
  };
  canvas.onpointerleave = () => onHover?.(null);
}
function activityPoints() { return (overview?.activity || []).map((a) => ({ value: Number(a.users) || 0, label: a.day.slice(5), day: a.day })); }
function drawCharts() {
  const pts = activityPoints();
  const readout = $('#chart-readout');
  const say = (p) => { readout.textContent = p ? `${p.value} active on ${p.day}` : `Active installations, last ${pts.length || 30} days`; };
  say(null);
  if (!$('#view-today').hidden) ribbonChart($('#ribbon-chart'), pts, { onHover: say });
  $('#audience-caption').textContent ||= 'Hover the ribbon to read a day.';
  if (!$('#view-audience').hidden) ribbonChart($('#audience-chart'), pts, { labels: true, onHover: (p) => { $('#audience-caption').textContent = p ? `${p.value} opted-in Macs active on ${p.day}` : 'Hover the ribbon to read a day.'; } });
}
new ResizeObserver(() => drawCharts()).observe(document.body);

// ---------- Today ----------
function renderToday() {
  const hour = new Date().getHours();
  $('#greeting').textContent = hour < 5 ? 'Still up' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  $('#today-title').textContent = hour >= 18 || hour < 5 ? 'Your engine tonight' : 'Your engine today';
  const w = overview?.wallpapers || [];
  const today = new Date().toISOString().slice(0, 10);
  const active = overview?.activity?.find((a) => a.day === today)?.users || 0;
  const eligible = Number(overview?.retention?.eligible || 0), retained = Number(overview?.retention?.retained || 0);
  const downloads = (overview?.downloads || []).reduce((s, d) => s + Number(d.count), 0);
  const vitals = [['Wallpapers live', w.length], ['Active today', active], ['Day-7 return', eligible ? `${Math.round(retained / eligible * 100)}%` : '—'], ['Downloads', downloads]];
  $('#vitals').replaceChildren(...vitals.map(([k, v]) => el('div', {}, el('dt', { textContent: k }), el('dd', { textContent: String(v) }))));
  const items = [];
  const pending = subs?.submissions.filter((s) => s.status === 'pending').length || 0;
  const waiting = subs?.submissions.filter((s) => s.status === 'approved').length || 0;
  const open = overview?.reports.filter((r) => r.status === 'open').length || 0;
  if (pending) items.push(['urgent', `${pending} ${pending === 1 ? 'submission is' : 'submissions are'} waiting for your review`, 'Start review', '#review']);
  if (open) items.push(['urgent', `${open} open ${open === 1 ? 'report' : 'reports'} from people using the app`, 'Open reports', '#reports']);
  if (waiting && subs.publishing !== 'on') items.push(['warn', `${waiting} approved ${waiting === 1 ? 'wallpaper waits' : 'wallpapers wait'} for publishing to be turned on`, 'See them', '#review']);
  if (subs && !subs.emailConfigured) items.push(['warn', 'Email is not set up, so artists will not hear from you', null, null]);
  if (subs && !subs.storageConnected) items.push(['warn', 'Storage is not connected to this site, so uploads and publishing are off', null, null]);
  if (!items.length) items.push(['calm', 'All clear. Nothing needs you right now.', null, null]);
  $('#needs-list').replaceChildren(...items.map(([kind, text, action, href]) => el('li', { className: kind }, el('span', { textContent: text }), action && el('a', { href, textContent: action }))));
}

// ---------- status bar ----------
function renderStatus() {
  if (!subs) return;
  const on = subs.publishing === 'on';
  const sw = $('#publishing-toggle'); sw.disabled = false; sw.setAttribute('aria-checked', String(on));
  sw.title = on ? 'Publishing is on: approving a wallpaper puts it in the app straight away.' : 'Publishing is off: approved wallpapers wait until you turn it on.';
  const light = (ok, label) => el('span', { className: `light ${ok ? 'ok' : 'warn'}`, title: label, role: 'img', ariaLabel: label });
  $('#lights').replaceChildren(light(subs.emailConfigured, subs.emailConfigured ? 'Email ready' : 'Email not set up'), light(subs.storageConnected, subs.storageConnected ? 'Storage connected' : 'Storage not connected'));
  const pending = subs.submissions.filter((s) => s.status === 'pending').length;
  $('#pending-count').hidden = !pending; $('#pending-count').textContent = pending;
  const open = overview?.reports.filter((r) => r.status === 'open').length || 0;
  $('#report-count').hidden = !open; $('#report-count').textContent = open;
}

// ---------- Review ----------
const quality = (s) => { const long = Math.max(s.pixelWidth, s.pixelHeight); return long >= 7680 ? '8K' : long >= 5120 ? '5K+' : long >= 3840 ? '4K' : 'below 4K'; };
const inQueue = () => (subs?.submissions || []).filter((s) => queueStatus === 'refused' ? ['refused', 'withdrawn'].includes(s.status) : s.status === queueStatus);
function renderQueue() {
  for (const b of $$('.queue-tabs button')) b.setAttribute('aria-selected', String(b.dataset.status === queueStatus));
  const list = inQueue();
  if (!list.some((s) => s.id === currentId)) currentId = list[0]?.id || null;
  $('#queue-list').replaceChildren(...(list.length ? list.map((s) => el('li', {}, el('button', { type: 'button', dataset: { id: s.id }, ariaCurrent: String(s.id === currentId), onclick: () => select(s.id) },
    ['refused', 'withdrawn'].includes(s.status) ? el('span') : el('img', { src: `/api/admin/submissions/${s.id}/thumbnail`, alt: '', loading: 'lazy' }),
    el('span', {}, el('strong', { textContent: s.title }), el('small', { textContent: `${s.authorName} · ${quality(s)}` }))))) :
    [el('li', { className: 'empty-list', textContent: queueStatus === 'pending' ? 'No submissions waiting.' : 'Nothing here yet.' })]));
  renderStage();
}
function select(id) { currentId = id; renderQueue(); $(`#queue-list [data-id="${id}"]`)?.focus(); }
function move(step) { const list = inQueue(), i = list.findIndex((s) => s.id === currentId); if (list.length) select(list[(i + step + list.length) % list.length].id); }

function renderStage() {
  const s = (subs?.submissions || []).find((x) => x.id === currentId);
  const screen = $('#screen'), form = $('#inspector');
  $('#stage-warning')?.remove();
  form.hidden = !s;
  $('#open-original').hidden = !s || ['refused', 'withdrawn'].includes(s.status);
  if (!s) { $('#live-actions').hidden = true; screen.replaceChildren(el('p', { className: 'empty', textContent: queueStatus === 'pending' ? 'Nothing waiting for review. New submissions appear here.' : 'Choose a wallpaper from the list.' })); return; }
  const file = `/api/admin/submissions/${s.id}/file`, thumb = `/api/admin/submissions/${s.id}/thumbnail`;
  $('#open-original').href = file;
  stopScene?.(); stopScene = null;
  const closed = ['refused', 'withdrawn'].includes(s.status);
  const mediaView = closed ? el('p', { className: 'empty', textContent: s.removed ? 'Taken down: the files were deleted from public storage.' : s.status === 'withdrawn' ? 'Withdrawn by the artist; the file was deleted.' : 'The file was deleted after refusal.' })
    : s.kind === 'Animated' ? el('video', { src: file, poster: thumb, muted: true, loop: true, autoplay: !reduce, playsInline: true, controls: reduce })
    : el('img', { src: file, alt: s.title });
  // The artist's browser makes the small preview, so it could show something else than the file that
  // gets published. The stage therefore always shows the real file and says so when it can't.
  const warn = (text) => { if (currentId === s.id && !$('#stage-warning')) $('#device').after(el('p', { id: 'stage-warning', className: 'stage-warning', role: 'alert', textContent: text })); };
  if (!closed) {
    mediaView.addEventListener('error', () => warn('This browser can’t show the original file. Use “Open original” and look at it before you approve: the small preview was made by the sender and may differ.'));
    mediaView.addEventListener(s.kind === 'Animated' ? 'loadedmetadata' : 'load', () => {
      const w = mediaView.naturalWidth || mediaView.videoWidth, h = mediaView.naturalHeight || mediaView.videoHeight;
      if (w && h && (w !== s.pixelWidth || h !== s.pixelHeight)) warn(`The sender said ${s.pixelWidth} × ${s.pixelHeight}, but the file is really ${w} × ${h}.`);
    });
  }
  if (s.extension === 'aetherscene' && s.status !== 'refused' && s.status !== 'published') {
    // Scenes: the picture or video with a live preview of the artist's effects and clock on top.
    const canvas = el('canvas', { className: 'scene-canvas', ariaHidden: 'true' });
    screen.replaceChildren(el('div', { className: 'scene-stack' }, mediaView, canvas));
    const id = s.id;
    Promise.all([api(`/api/admin/submissions/${id}/scene`), import('/scene-preview.js?v=2')]).then(([info, mod]) => {
      if (currentId !== id || !info.scene) return;
      stopScene = mod.startScene(canvas, info.scene, { trail: true, reduced: reduce });
      const effects = info.scene.layers.map((l) => l.kind).join(', ') || 'No effects';
      const c = info.scene.clock;
      const clock = c ? `${c.style} clock, ${c.color || 'default colour'}, ${c.placement}` : 'No clock';
      $('#insp-facts').append(el('dt', { textContent: 'Scene' }), el('dd', { textContent: `${effects}. ${clock}. The app draws these with Metal; this is a close preview.` }));
      // App 0.63.3+: painted effect areas and the sliders the artist offers.
      const masked = info.scene.layers.filter((l) => l.mask).map((l) => l.kind);
      const sliders = info.scene.layers.filter((l) => l.artistControl)
        .map((l) => `“${l.artistControl.label || l.kind}” (${l.artistControl.setting.toLowerCase()} of ${l.kind})`);
      if (masked.length) $('#insp-facts').append(el('dt', { textContent: 'Painted areas' }), el('dd', { textContent: `${masked.join(', ')} only show where the artist painted them.` }));
      if (sliders.length) $('#insp-facts').append(el('dt', { textContent: 'Artist sliders' }), el('dd', { textContent: sliders.join(', ') }));
      // The preview clip the app recorded when exporting: the Scene as the app draws it.
      if (info.clip) {
        const clip = el('video', { src: `/api/admin/submissions/${id}/clip`, muted: true, loop: true, autoplay: !reduce, playsInline: true, controls: true, className: 'scene-clip' });
        $('#insp-facts').append(el('dt', { textContent: 'Preview clip' }), el('dd', {}, clip));
      }
    }).catch(() => toast('The scene preview could not be loaded.', true));
  } else {
    screen.replaceChildren(mediaView);
  }
  // Subject (0.64.3): where the artist marked the subject; the reviewer can move it before approving.
  focusDraft = s.focusPoint || null;
  $('#insp-subject').hidden = closed;
  $('#insp-subject-hint').textContent = s.status === 'pending'
    ? 'Ultrawide and portrait displays crop around this point. Move it if it misses the subject; Save or Approve keeps your change.'
    : 'Ultrawide and portrait displays crop around this point.';
  if (!closed) {
    const id = s.id;
    focusModule().then(({ focusPicker }) => {
      if (currentId !== id) return;
      focusPicker($('#insp-focus'), { src: thumb, point: focusDraft, disabled: s.status !== 'pending', onChange: (p) => { focusDraft = p; } });
    }).catch(() => toast('The subject marker could not be loaded.', true));
  } else $('#insp-focus').replaceChildren();
  $('#insp-status').textContent = s.removed ? 'Taken down' : { pending: 'Waiting for review', approved: 'Approved, waiting to publish', published: 'Live in the app', refused: 'Refused', withdrawn: 'Withdrawn by the artist' }[s.status];
  $('#insp-status').className = `pill ${s.removed ? 'removed' : s.status}`;
  $('#insp-title').textContent = s.title;
  $('#insp-author').textContent = `by ${s.authorName}`;
  const f = form.elements, editable = s.status === 'pending';
  f.title.value = s.title; f.authorName.value = s.authorName; f.tags.value = s.tags.join(', ');
  f.category.replaceChildren(...[...subs.categories, ...(subs.categories.some((c) => c.value === s.category) ? [] : [{ value: s.category, title: s.category }])].map((c) => new Option(c.title, c.value, false, c.value === s.category)));
  for (const input of [f.title, f.authorName, f.tags, f.category]) input.disabled = !editable;
  const facts = [['File', `${s.extension === 'aetherscene' ? 'Scene with a ' + (s.kind === 'Animated' ? 'video' : 'still') : s.kind === 'Animated' ? 'Video' : 'Still'}, ${s.extension.toUpperCase()}, ${s.pixelWidth} × ${s.pixelHeight} (${quality(s)}), ${(s.byteCount / 1048576).toFixed(1)} MB`],
    ['Email', s.fromAccount ? s.authorEmail : `${s.authorEmail} (not confirmed: sent with the quick form)`], ['Website', s.authorURL || 'None'], ['AI tools', s.aiTools === 'yes' ? 'Yes' : 'No'],
    ['Rights', s.agreementVersion ? `Accepted the Artist Agreement (version ${s.agreementVersion}) on ${s.rightsConfirmedAt} UTC` : `Confirmed the older contribution terms on ${s.rightsConfirmedAt} UTC`], ['Sent', `${s.submittedAt} UTC`],
    ['Emails', `Received: ${s.receivedEmail || '—'}${s.decisionEmail ? `, decision: ${s.decisionEmail}` : ''}`]];
  if (s.publishedAt) facts.push([s.removed ? 'Was live from' : 'Live since', `${s.publishedAt} UTC`]);
  $('#insp-facts').replaceChildren(...facts.flatMap(([k, v]) => [el('dt', { textContent: k }), el('dd', {}, k === 'Website' && s.authorURL ? el('a', { href: s.authorURL, target: '_blank', rel: 'noopener noreferrer', textContent: v }) : v)]));
  $('#insp-note').textContent = s.refusalReason ? `${s.removed ? 'Take-down note' : 'Refusal reason'}: ${s.refusalReason}` : s.description ? `Note from the artist: ${s.description}` : '';
  renderMarked(s, closed);
  $('#decision').hidden = !editable;
  $('#live-actions').hidden = s.status !== 'published';
  $('#test-publish').hidden = !subs.storageConnected;
  $('#approve').firstChild.textContent = subs.publishing === 'on' ? 'Approve and publish ' : 'Approve ';
}
// ---------- Watermarked copies (0.66) ----------
// The public only ever gets a copy with the mark inside the picture. Stills are marked here in the browser;
// videos (and pictures this browser can't open) with Packaging/mark-wallpaper.swift on the Mac.
const markModule = () => import('/admin/mark.js?v=1');
const extensionOf = (name) => (name.split('.').pop() || '').toLowerCase();
let choosing = null;
function chooseMarked(use) { choosing = use; $('#marked-file').value = ''; $('#marked-file').click(); }
$('#marked-file').onchange = () => { const file = $('#marked-file').files[0], use = choosing; choosing = null; if (file && use) use(file); };
async function makeMarked(target, src, extension, progress) {
  const { markPicture, uploadMarked } = await markModule();
  const copy = await markPicture(src, extension);
  await uploadMarked(target, copy.file, copy.extension, progress);
}
async function sendMarked(target, file, progress) { const { uploadMarked } = await markModule(); await uploadMarked(target, file, extensionOf(file.name), progress); }
const stillExtension = (s) => s.extension === 'aetherscene' ? 'png' : s.extension;
async function ensureMarked(s) {
  if (s.marked) return;
  if (s.kind === 'Animated') throw new Error('Choose the watermarked video first. Make it with mark-wallpaper on your Mac.');
  toast('Making the watermarked copy…');
  await makeMarked(`submission/${s.id}`, `/api/admin/submissions/${s.id}/file`, stillExtension(s));
  s.marked = true;
}
function renderMarked(s, closed) {
  const open = !closed && s.status !== 'published', still = s.kind !== 'Animated';
  $('#insp-marked').hidden = !open;
  if (!open) return;
  $('#insp-marked-hint').textContent = s.marked ? 'Ready. This copy goes to everyone; the original stays private for supporters.'
    : still ? 'Made automatically when you approve. Everyone gets this copy; the original stays private for supporters.'
      : 'A video needs one more step: make the copy with mark-wallpaper on your Mac, then choose it here before you approve.';
  $('#mark-make').hidden = !still; $('#mark-make').textContent = s.marked ? 'Make it again' : 'Make it now';
}
async function marking(work) {
  const buttons = [$('#mark-make'), $('#mark-choose')]; buttons.forEach((b) => (b.disabled = true));
  try { await work(); toast('The watermarked copy is stored.'); await loadSubs(); } catch (e) { toast(e.message, true); } finally { buttons.forEach((b) => (b.disabled = false)); }
}
$('#mark-make').onclick = () => { const s = subs.submissions.find((x) => x.id === currentId); if (s) marking(async () => { s.marked = false; await ensureMarked(s); }); };
$('#mark-choose').onclick = () => { const id = currentId; chooseMarked((file) => marking(() => sendMarked(`submission/${id}`, file))); };

// Wallpapers published before clean files became private, moved over in four steps.
let protection = null, protecting = false;
const inState = (...states) => (protection || []).filter((w) => states.includes(w.state));
async function loadProtection() { try { protection = (await api('/api/admin/marked')).wallpapers; } catch { protection = null; } renderProtection(); }
function renderProtection() {
  const box = $('#protect'), left = inState('open', 'marked', 'prepared', 'protected');
  box.hidden = !left.length; if (!left.length) return;
  const n = (state) => inState(state).length, stills = inState('open').filter((w) => w.kind !== 'Animated').length;
  $('#protect-summary').textContent = [[n('open'), 'still public without a watermark'], [n('marked'), 'copied'], [n('prepared'), 'ready to switch'], [n('protected'), 'switched, old file still public'], [n('done'), 'done']].filter(([c]) => c).map(([c, t]) => `${c} ${t}`).join(' · ');
  $('#protect-mark').disabled = protecting || !stills; $('#protect-prepare').disabled = protecting || !n('marked');
  $('#protect-switch').disabled = protecting || !n('prepared'); $('#protect-clean').disabled = protecting || !n('protected');
  $('#protect-videos').replaceChildren(...inState('open').filter((w) => w.kind === 'Animated').map((w) => el('li', {}, el('span', { textContent: `${w.title} (video)` }),
    el('button', { type: 'button', disabled: protecting, textContent: 'Choose the watermarked video…', onclick: () => chooseMarked((file) => protect([w], (x, say) => sendMarked(`catalog/${x.id.toLowerCase()}`, file, (p) => say(`Uploading ${x.title}: ${Math.round(p * 100)}%`)))) }))));
}
// One after another; a failure stops there and says which wallpaper it was. What is done stays done.
async function protect(list, work) {
  if (protecting) return;
  protecting = true; renderProtection();
  const say = (text) => { $('#protect-status').textContent = text; };
  let done = 0;
  try { for (const w of list) { say(`${done + 1} of ${list.length}: ${w.title}`); await work(w, say); done++; } say(`Finished ${done} of ${list.length}.`); }
  catch (e) { say(`Stopped at “${list[done].title}”: ${e.message}`); } finally { protecting = false; await loadProtection(); }
}
async function confirmProtect(title, text, action) {
  const d = $('#protect-dialog'); $('#protect-dialog-title').textContent = title; $('#protect-dialog-text').textContent = text; $('#protect-dialog-go').textContent = action;
  d.returnValue = ''; d.showModal(); await new Promise((r) => d.addEventListener('close', r, { once: true })); return d.returnValue === 'confirm';
}
$('#protect-mark').onclick = () => protect(inState('open').filter((w) => w.kind !== 'Animated'), (w) => makeMarked(`catalog/${w.id.toLowerCase()}`, `/api/admin/marked/catalog/${w.id}/original`, w.extension));
$('#protect-prepare').onclick = () => protect(inState('marked'), (w) => api(`/api/admin/marked/catalog/${w.id}/prepare`, 'POST', {}));
$('#protect-switch').onclick = async () => {
  const n = inState('prepared').length;
  if (!await confirmProtect(`Switch ${n} ${n === 1 ? 'wallpaper' : 'wallpapers'}?`, 'The live catalog then points to the watermarked copies. Aether versions before 0.66 draw a second watermark on new downloads. The old catalog is backed up first.', 'Switch the catalog')) return;
  try { const r = await api('/api/admin/marked/switch', 'POST', {}); toast(`${r.switched} ${r.switched === 1 ? 'wallpaper' : 'wallpapers'} switched.`); } catch (e) { toast(e.message, true); }
  await loadProtection();
};
$('#protect-clean').onclick = async () => {
  const list = inState('protected');
  if (!await confirmProtect(`Delete ${list.length} public ${list.length === 1 ? 'original' : 'originals'}?`, 'This can’t be undone. Each private original is checked first. Afterwards purge the cache for cdn.aetherart.app in Cloudflare, or old copies stay reachable for a while.', 'Delete public originals')) return;
  protect(list, (w) => api(`/api/admin/marked/catalog/${w.id}/clean-up`, 'POST', {}));
};

function edits() { const f = $('#inspector').elements; return { title: f.title.value, authorName: f.authorName.value, category: f.category.value, tags: f.tags.value.split(',').map((t) => t.trim()).filter(Boolean), focusPoint: focusDraft }; }
async function busy(work) {
  const buttons = $$('#decision button'); buttons.forEach((b) => (b.disabled = true));
  try { await work(); showError(''); } catch (e) { toast(e.message, true); } finally { buttons.forEach((b) => (b.disabled = false)); }
}
$('#save').onclick = () => busy(async () => { await api(`/api/admin/submissions/${currentId}`, 'PATCH', edits()); toast('Changes saved'); await loadSubs(); });
$('#approve').onclick = () => busy(async () => {
  const s = subs.submissions.find((x) => x.id === currentId), next = inQueue()[inQueue().findIndex((x) => x.id === currentId) + 1]?.id;
  await api(`/api/admin/submissions/${s.id}`, 'PATCH', edits());
  await ensureMarked(s);
  const r = await api(`/api/admin/submissions/${s.id}/approve`, 'POST', {});
  const title = edits().title; toast(r.waiting ? `Approved “${title}”. It goes live when publishing is on.` : `“${title}” is live. The artist has been emailed.`);
  currentId = next || null; await loadSubs();
});
$('#refuse').onclick = () => {
  refusing = subs.submissions.find((x) => x.id === currentId); if (!refusing) return;
  $('#refuse-title').textContent = refusing.title; $('#refuse-reason').value = ''; $('#refuse-error').textContent = '';
  $('#refuse-dialog').showModal(); $('#refuse-reason').focus();
};
$('#refuse-cancel').onclick = () => $('#refuse-dialog').close();
$('#refuse-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const reason = $('#refuse-reason').value.trim();
  if (reason.length < 5) { $('#refuse-error').textContent = 'Write a reason of at least 5 characters.'; return; }
  const send = $('#refuse-send'); send.disabled = true;
  try {
    const next = inQueue()[inQueue().findIndex((x) => x.id === refusing.id) + 1]?.id;
    const r = await api(`/api/admin/submissions/${refusing.id}/refuse`, 'POST', { reason });
    $('#refuse-dialog').close();
    toast(r.email === 'sent' ? `Refused “${refusing.title}”. The reason was emailed.` : `Refused, but the email was not sent (${r.email}).`, r.email !== 'sent');
    currentId = next || null; await loadSubs();
  } catch (err) { $('#refuse-error').textContent = err.message; } finally { send.disabled = false; }
});
for (const b of $$('.queue-tabs button')) b.onclick = () => { queueStatus = b.dataset.status; currentId = null; renderQueue(); };
for (const b of $$('.stage-tools button')) b.onclick = () => {
  for (const o of $$('.stage-tools button')) o.setAttribute('aria-pressed', String(o === b));
  $('#device').className = `device ${b.dataset.device}`;
};
// ---------- Take down (20 Dec 2026) ----------
// From the Live tab or a Library tile: removes the wallpaper from catalog.json; optional email to the artist.
let takingDown = null;
function openTakedown(id, title, hasArtist) {
  takingDown = { id, title };
  $('#takedown-title').textContent = title; $('#takedown-reason').value = ''; $('#takedown-error').textContent = '';
  $('#takedown-notify').checked = hasArtist; $('#takedown-notify').closest('label').hidden = !hasArtist;
  $('#takedown-dialog').showModal(); $('#takedown-reason').focus();
}
$('#takedown').onclick = () => { const s = subs.submissions.find((x) => x.id === currentId); if (s?.wallpaperID) openTakedown(s.wallpaperID, s.title, true); };
$('#takedown-cancel').onclick = () => $('#takedown-dialog').close();
$('#takedown-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const send = $('#takedown-send'); send.disabled = true;
  try {
    const r = await api(`/api/admin/catalog/${encodeURIComponent(takingDown.id)}/remove`, 'POST', { reason: $('#takedown-reason').value.trim(), notify: $('#takedown-notify').checked && !$('#takedown-notify').closest('label').hidden });
    $('#takedown-dialog').close();
    if (overview) overview.wallpapers = overview.wallpapers.filter((w) => w.id.toLowerCase() !== String(r.removed).toLowerCase());
    toast(`“${takingDown.title}” was taken down${r.email === 'sent' ? ' and the artist was emailed' : r.email ? `, but the email was not sent (${r.email})` : ''}.`, Boolean(r.email && r.email !== 'sent'));
    currentId = null; await loadSubs(); renderLibrary();
  } catch (err) { $('#takedown-error').textContent = err.message; } finally { send.disabled = false; }
});

// ---------- Test publish (20 Dec 2026) ----------
$('#test-publish').onclick = () => busy(async () => {
  const s = subs.submissions.find((x) => x.id === currentId); if (!s) return;
  await api(`/api/admin/submissions/${s.id}`, 'PATCH', edits());
  await ensureMarked(s);
  const r = await api(`/api/admin/submissions/${s.id}/test-publish`, 'POST', {});
  $('#test-title').textContent = s.title;
  $('#test-checks').replaceChildren(...r.checks.map((c) => el('li', { textContent: c })));
  const link = (href, text) => el('a', { href, target: '_blank', rel: 'noopener noreferrer', textContent: text });
  $('#test-links').replaceChildren('Open the ', link(r.entry.remoteAsset.url, 'published file'), ', its ', link(r.entry.remoteAsset.thumbnailURL, 'preview'), ' or ', link(r.catalogURL, 'catalog-test.json'), '. The submission is still waiting for your decision.');
  $('#test-dialog').showModal();
});
$('#test-clear').onclick = async () => {
  try { const r = await api('/api/admin/test-publish', 'DELETE'); toast(`Deleted ${r.removed} test ${r.removed === 1 ? 'file' : 'files'} and catalog-test.json.`); $('#test-dialog').close(); }
  catch (err) { toast(err.message, true); }
};

document.addEventListener('keydown', (e) => {
  if ($('#view-review').hidden || e.metaKey || e.ctrlKey || e.altKey || document.querySelector('dialog[open]')) return;
  if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) return;
  const k = e.key.toLowerCase();
  if (k === 'j' || e.key === 'ArrowDown') { move(1); e.preventDefault(); }
  else if (k === 'k' || e.key === 'ArrowUp') { move(-1); e.preventDefault(); }
  else if (k === 'a' && !$('#decision').hidden && !$('#approve').disabled) { $('#approve').click(); e.preventDefault(); }
  else if (k === 'r' && !$('#decision').hidden) { $('#refuse').click(); e.preventDefault(); }
});

// ---------- publishing switch ----------
$('#publishing-toggle').onclick = async () => {
  const turningOn = subs.publishing !== 'on';
  if (turningOn) {
    const d = $('#publish-dialog'); d.returnValue = ''; d.showModal();
    await new Promise((r) => d.addEventListener('close', r, { once: true }));
    if (d.returnValue !== 'confirm') return;
  }
  $('#publishing-toggle').disabled = true;
  try {
    let r = await api('/api/admin/settings/publishing', 'PUT', { value: turningOn ? 'on' : 'off' });
    let published = r.published || 0;
    while (turningOn && r.remaining > 0 && r.published > 0) { r = await api('/api/admin/submissions/publish', 'POST', {}); published += r.published || 0; }
    toast(turningOn ? (published ? `Publishing is on. ${published} waiting ${published === 1 ? 'wallpaper is' : 'wallpapers are'} now live.` : 'Publishing is on.') : 'Publishing is off. Approved wallpapers will wait.');
    if (r.error) toast(r.error, true);
  } catch (e) { toast(e.message, true); }
  await loadSubs();
};

// ---------- Library ----------
function renderLibrary() {
  if (!overview) return;
  const ratings = new Map(overview.ratings.map((x) => [x.wallpaper_id.toLowerCase(), x]));
  const downloads = new Map(overview.downloads.map((x) => [x.wallpaper_id.toLowerCase(), Number(x.count)]));
  const keeps = new Map((overview.keeps || []).map((x) => [x.wallpaper_id.toLowerCase(), Number(x.count)]));
  const all = overview.wallpapers, author = (w) => w.author || 'Aether';
  const select = $('#category'), previous = select.value;
  while (select.options.length > 1) select.remove(1);
  for (const c of [...new Set(all.map((w) => w.category))].sort()) select.add(new Option(c, c));
  select.value = previous;
  const q = $('#search').value.toLowerCase(), sort = $('#sort').value;
  const list = all.filter((w) => (!select.value || w.category === select.value) && (!libKind || w.kind === libKind) && `${w.title} ${(w.tags || []).join(' ')} ${author(w)}`.toLowerCase().includes(q))
    .map((w) => ({ w, r: ratings.get(w.id.toLowerCase()), d: downloads.get(w.id.toLowerCase()) || 0, k: keeps.get(w.id.toLowerCase()) || 0 }))
    .sort((a, b) => sort === 'title' ? a.w.title.localeCompare(b.w.title) : sort === 'rating' ? (b.r?.average || 0) - (a.r?.average || 0) : sort === 'keeps' ? b.k - a.k : b.d - a.d);
  $('#library-summary').textContent = `${list.length} of ${all.length} wallpapers · updated ${new Date(overview.asOf).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  $('#tiles').replaceChildren(...list.map(({ w, r, d, k }) => {
    const p = w.palette || {}, g = `linear-gradient(135deg, #${p.primary || '1D1947'}, #${p.secondary || '151236'} 60%, #${p.accent || '8E5BFF'})`;
    const img = el('img', { src: `/api/admin/catalog-thumbnail/${w.id}`, alt: '', loading: 'lazy' });
    img.onerror = () => img.remove(); // palette gradient stays as the tile
    if (w.focusPoint) img.style.objectPosition = `${w.focusPoint.x * 100}% ${w.focusPoint.y * 100}%`;
    const subject = el('button', { type: 'button', className: `set-subject${w.focusPoint ? ' marked' : ''}`, textContent: w.focusPoint ? 'Subject marked' : 'Mark subject',
      ariaLabel: `${w.focusPoint ? 'Change' : 'Mark'} the subject of ${w.title}`, onclick: () => openFocus(w) });
    const down = el('button', { type: 'button', className: 'take-down', textContent: 'Take down', ariaLabel: `Take down ${w.title}`, onclick: () => openTakedown(w.id, w.title, Boolean((subs?.submissions || []).find((x) => x.status === 'published' && x.wallpaperID?.toLowerCase() === w.id.toLowerCase()))) });
    return el('li', { className: 'tile', style: { '--g': g } }, img, subject, down, el('span', { className: 'kind', textContent: w.kind === 'Animated' ? 'Animated' : 'Still' }),
      el('div', { className: 'info' }, el('strong', { textContent: w.title }),
        el('small', {}, el('span', { textContent: author(w) }), el('span', { textContent: r ? `★ ${Number(r.average).toFixed(1)} (${r.count})` : 'Not rated' }), el('span', { textContent: `↓ ${d}` }), el('span', { textContent: `Kept ${k}`, title: 'Kept on a desktop for a day' }))));
  }));
  $('#download-note').textContent = overview.definitions?.downloads || '';
}
// Subject of a wallpaper already in the catalog (0.64.3): saved straight into catalog.json.
let focusEditing = null, focusEditDraft = null;
async function openFocus(w) {
  focusEditing = w; focusEditDraft = w.focusPoint || null;
  $('#focus-title').textContent = w.title; $('#focus-error').textContent = '';
  try {
    const { focusPicker } = await focusModule();
    focusPicker($('#focus-edit'), { src: `/api/admin/catalog-thumbnail/${w.id}`, point: focusEditDraft, onChange: (p) => { focusEditDraft = p; } });
  } catch { toast('The subject marker could not be loaded.', true); return; }
  $('#focus-dialog').showModal(); $('#focus-edit .focus-dot')?.focus();
}
$('#focus-cancel').onclick = () => $('#focus-dialog').close();
$('#focus-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const w = focusEditing, save = $('#focus-save'); if (!w) return;
  save.disabled = true;
  try {
    const r = await api(`/api/admin/catalog/${encodeURIComponent(w.id)}/focus`, 'PUT', { focusPoint: focusEditDraft });
    // The overview's catalog can be cached for a minute, so update the local copy now.
    if (r.focusPoint) w.focusPoint = r.focusPoint; else delete w.focusPoint;
    $('#focus-dialog').close(); renderLibrary();
    toast(!r.changed ? 'Nothing changed.' : r.focusPoint ? `Subject of “${w.title}” saved in the catalog.` : `“${w.title}” uses the centre again.`);
  } catch (err) { $('#focus-error').textContent = err.message; } finally { save.disabled = false; }
});
for (const s of ['#search', '#category', '#sort']) $(s).addEventListener('input', renderLibrary);
for (const b of $$('.chips button')) b.onclick = () => { libKind = b.dataset.kind; for (const o of $$('.chips button')) o.setAttribute('aria-pressed', String(o === b)); renderLibrary(); };

// ---------- Audience ----------
function renderAudience() {
  if (!overview) return;
  const eligible = Number(overview.retention?.eligible || 0), retained = Number(overview.retention?.retained || 0), share = eligible ? retained / eligible : 0;
  $('#retention').textContent = eligible ? `${Math.round(share * 100)}%` : '—';
  $('#gauge-arc').style.strokeDashoffset = String(314 * (1 - share));
  $('#retention-note').textContent = eligible ? `${retained} of ${eligible} Macs came back a week after first use.` : 'Not enough data yet.';
  const p = overview.purchases || {};
  $('#purchases').textContent = p.status === 'connected' ? `${p.units} sold (${p.date})` : 'Not connected';
  $('#sales-note').textContent = (p.message || '') + (p.proceeds ? ' ' + Object.entries(p.proceeds).map(([c, v]) => `${c} ${Number(v).toFixed(2)}`).join(', ') : '');
}

// ---------- Artists ----------
let artists = null;
async function loadArtists() {
  try { artists = await api('/api/admin/artists'); } catch (e) { artists = null; $('#artists-note').textContent = e.message; }
  renderArtists();
  loadAccounts();
}

// ---------- Artist accounts ----------
let accounts = null;
async function loadAccounts() {
  try {
    const [a, s] = await Promise.all([api('/api/admin/accounts'), api('/api/admin/submissions')]);
    accounts = a.accounts; $('#open-form').checked = s.openForm !== 'off'; $('#accounts-note').textContent = '';
  } catch (e) { accounts = null; $('#accounts-note').textContent = e.message; }
  renderAccounts();
}
function renderAccounts() {
  if (!accounts) return;
  $('#account-list').replaceChildren(...(accounts.length ? accounts.map((a) => {
    const pic = el('span', { className: 'account-pic', textContent: a.avatar ? '' : (a.name || a.email).charAt(0).toUpperCase() });
    if (a.avatar) pic.style.backgroundImage = `url("${a.avatar}")`;
    const flags = [a.verified ? 'Verified' : '', a.blocked ? 'Blocked' : ''].filter(Boolean);
    const verify = el('button', { type: 'button', textContent: a.verified ? 'Remove Badge' : 'Verify' });
    verify.onclick = () => patchAccount(a, { verified: !a.verified }, a.verified ? `${a.name} is no longer verified` : `${a.name} is verified`);
    const block = el('button', { type: 'button', className: a.blocked ? '' : 'ghost-danger', textContent: a.blocked ? 'Unblock' : 'Block…' });
    block.onclick = () => { if (!a.blocked && !confirm(`Block ${a.name || a.email}? They are logged out and can’t send new work.`)) return; patchAccount(a, { blocked: !a.blocked }, a.blocked ? 'Unblocked' : 'Blocked'); };
    return el('li', { className: a.blocked ? 'blocked' : '' },
      el('div', { className: 'who' }, pic, el('strong', { textContent: a.name || 'No name yet' }), el('small', { textContent: a.email }),
        ...flags.map((f) => el('span', { className: `pill ${f === 'Blocked' ? 'refused' : ''}`, textContent: f }))),
      el('p', { className: 'totals', textContent: `${a.submitted} sent · ${a.published} live · ${a.pending} in review · ${a.refused} not accepted · joined ${new Date(a.createdAt.replace(' ', 'T') + 'Z').toLocaleDateString()}` }),
      a.bio ? el('p', { className: 'bio', textContent: a.bio }) : null,
      el('div', { className: 'account-actions' }, verify, block));
  }) : [el('li', { className: 'empty-list', textContent: 'No artist accounts yet.' })]));
}
async function patchAccount(a, change, message) {
  try { await api(`/api/admin/accounts/${a.id}`, 'PATCH', change); toast(message); } catch (e) { toast(e.message, true); }
  loadAccounts();
}
$('#open-form').onchange = async (event) => {
  const on = event.target.checked;
  if (!on && !confirm('Close the quick form? From now on, artists must sign up or log in to send art.')) { event.target.checked = true; return; }
  try { await api('/api/admin/settings/open-form', 'PUT', { value: on ? 'on' : 'off' }); toast(on ? 'The quick form is open' : 'The quick form is closed. Artists send art from their accounts.'); }
  catch (e) { toast(e.message, true); event.target.checked = !on; }
};
function renderArtists() {
  if (!artists) return;
  const select = $('#featured-artist');
  while (select.options.length > 1) select.remove(1);
  for (const a of artists.artists) select.add(new Option(a.name, a.name));
  select.value = artists.featured || '';
  const last = artists.lastEmailed ? new Date(artists.lastEmailed) : null;
  const button = $('#email-artists');
  button.disabled = !artists.emailConfigured || !artists.artists.length || (last && Date.now() - last < 7 * 864e5);
  $('#artists-note').textContent = !artists.emailConfigured ? 'Email is not set up, so artists can’t be emailed yet.'
    : last ? `Last emailed ${last.toLocaleDateString()}. You can email them again a week later.` : 'Each artist gets one email with the numbers for their wallpapers.';
  $('#artist-list').replaceChildren(...(artists.artists.length ? artists.artists.map((a) => el('li', {},
    el('div', { className: 'who' }, el('strong', { textContent: a.name }), el('small', { textContent: a.email })),
    el('p', { className: 'totals', textContent: `${a.wallpapers.length} ${a.wallpapers.length === 1 ? 'wallpaper' : 'wallpapers'} · ↓ ${a.downloads} · Kept ${a.keeps}` }),
    el('ul', {}, ...a.wallpapers.map((w) => el('li', { textContent: `${w.title}: ↓ ${w.downloads} · Kept ${w.keeps}` })))))
    : [el('li', { className: 'empty-list', textContent: 'No published artists yet. Artists appear here once their work is live.' })]));
}
$('#featured-artist').onchange = async (event) => {
  const name = event.target.value;
  try { await api('/api/admin/settings/featured-artist', 'PUT', { name }); artists.featured = name; toast(name ? `${name} is featured on the homepage` : 'No featured artist'); }
  catch (e) { toast(e.message, true); event.target.value = artists.featured || ''; }
};
$('#email-artists').onclick = async () => {
  if (!confirm('Email every published artist their numbers now?')) return;
  $('#email-artists').disabled = true;
  try { const r = await api('/api/admin/artists/email', 'POST', {}); toast(`Emailed ${r.sent} ${r.sent === 1 ? 'artist' : 'artists'}${r.failed ? `, ${r.failed} failed` : ''}`); }
  catch (e) { toast(e.message, true); }
  await loadArtists();
};

// ---------- Reports ----------
function renderReports() {
  if (!overview) return;
  const titles = new Map(overview.wallpapers.map((w) => [w.id.toLowerCase(), w.title]));
  $('#report-list').replaceChildren(...(overview.reports.length ? overview.reports.map((r) => {
    const status = el('select', { ariaLabel: `Status of report about ${titles.get(r.wallpaper_id) || r.wallpaper_id}` });
    for (const [v, label] of [['open', 'Open'], ['reviewing', 'Reviewing'], ['resolved', 'Resolved'], ['dismissed', 'Dismissed']]) status.add(new Option(label, v));
    status.value = r.status;
    status.onchange = async () => {
      status.disabled = true;
      try { await api('/api/admin/reports', 'PATCH', { id: r.id, status: status.value }); r.status = status.value; toast('Report updated'); renderReports(); renderStatus(); renderToday(); }
      catch (e) { status.value = r.status; toast(e.message, true); } finally { status.disabled = false; }
    };
    return el('li', { className: r.status }, el('strong', { textContent: titles.get(r.wallpaper_id) || r.wallpaper_id }), status,
      el('p', { textContent: `${r.reason} · ${r.created_at} UTC` }), r.details ? el('p', { textContent: r.details }) : null);
  }) : [el('li', { className: 'empty-list', textContent: 'No reports received.' })]));
}

// ---------- loading ----------
async function loadOverview() {
  try { overview = await api('/api/admin/overview'); $('#status').textContent = `Live catalog and opted-in activity · updated ${new Date(overview.asOf).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`; showError(''); }
  catch (e) { showError(e.message); $('#status').textContent = 'Could not refresh. Showing the last data, if any.'; }
}
async function loadSubs() {
  try { subs = await api('/api/admin/submissions'); } catch (e) { showError(e.message); }
  renderStatus(); renderToday(); if (subs) renderQueue();
}
async function refresh() {
  $('#refresh').disabled = true;
  await Promise.all([loadOverview(), loadSubs(), loadArtists(), protecting ? null : loadProtection()]);
  renderStatus(); renderToday(); renderLibrary(); renderAudience(); renderReports(); drawCharts();
  $('#refresh').disabled = false;
}
$('#refresh').onclick = refresh;
route(); refresh();
setInterval(() => { if (!document.hidden && !document.querySelector('dialog[open]')) refresh(); }, 60000);
}
