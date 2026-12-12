import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, statSync} from 'node:fs';

const pages = ['index', 'support', 'privacy', 'brand', 'copyright', 'content-terms', 'artist-agreement', 'submit', 'scenes', 'changelog']; // artist.html is the signed-in, noindex portal
const meta = (html, attr, name) => html.match(new RegExp(`<meta ${attr}="${name}" content="([^"]*)">`))?.[1];

test('public pages carry Open Graph and Twitter Card tags', () => {
  for (const page of pages) {
    const html = readFileSync(new URL(`../dist/${page}.html`, import.meta.url), 'utf8');
    for (const p of ['og:type', 'og:site_name', 'og:title', 'og:description', 'og:url', 'og:image', 'og:image:alt'])
      assert.ok(meta(html, 'property', p), `${page}: missing ${p}`);
    assert.equal(meta(html, 'name', 'twitter:card'), 'summary_large_image', `${page}: twitter:card`);
    assert.equal(meta(html, 'property', 'og:image'), 'https://aetherart.app/assets/og-image.png', `${page}: og:image must be absolute`);
    assert.match(meta(html, 'property', 'og:url'), /^https:\/\/aetherart\.app\//, `${page}: og:url`);
  }
});

test('share image exists, is 1200x630 and small enough for every network', () => {
  const file = new URL('../dist/assets/og-image.png', import.meta.url);
  const png = readFileSync(file);
  assert.equal(png.readUInt32BE(16), 1200);
  assert.equal(png.readUInt32BE(20), 630);
  assert.ok(statSync(file).size < 1024 * 1024, 'keep the share image under 1 MB');
});
