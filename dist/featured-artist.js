// Featured Artist on the homepage (Aether 0.64). The owner picks the artist in the Observatory;
// the section stays hidden when no artist is chosen or the service is unavailable.
const section = document.getElementById('featured-artist');
async function show() {
  let data;
  try {
    const response = await fetch('/api/featured-artist', { headers: { Accept: 'application/json' } });
    if (!response.ok) return;
    data = await response.json();
  } catch { return; }
  const artist = data?.artist;
  if (!artist || !Array.isArray(artist.wallpapers) || !artist.wallpapers.length) return;
  for (const node of section.querySelectorAll('[data-artist-name]')) node.textContent = artist.name;
  const list = section.querySelector('[data-artist-work]');
  list.replaceChildren(...artist.wallpapers.map((w) => {
    const item = document.createElement('li');
    const img = document.createElement('img');
    img.src = `/api/catalog-thumbnail/${encodeURIComponent(w.id)}`;
    img.alt = w.title;
    img.loading = 'lazy';
    img.width = 440; img.height = 275;
    const title = document.createElement('span');
    title.textContent = w.kind === 'Animated' ? `${w.title} (animated)` : w.title;
    item.append(img, title);
    return item;
  }));
  const link = section.querySelector('[data-artist-link]');
  if (typeof artist.url === 'string' && artist.url.startsWith('https://')) { link.href = artist.url; link.hidden = false; }
  section.hidden = false;
}
if (section) show();
