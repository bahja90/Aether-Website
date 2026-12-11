import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, statSync} from 'node:fs';

const headers = readFileSync(new URL('../dist/_headers', import.meta.url), 'utf8');

test('security headers apply to every page', () => {
  for (const h of ['Strict-Transport-Security', 'Content-Security-Policy', 'X-Frame-Options: DENY', 'X-Content-Type-Options: nosniff'])
    assert.ok(headers.includes(h), `missing ${h}`);
  const csp = headers.match(/Content-Security-Policy: (.*)/)[1];
  for (const d of ["default-src 'self'", "script-src 'self'", "frame-ancestors 'none'", "object-src 'none'"])
    assert.ok(csp.includes(d), `CSP missing ${d}`);
  assert.ok(!/script-src[^;]*'unsafe-inline'/.test(csp), 'scripts must not allow inline code');
});

test('pages load no inline or third-party scripts (CSP-compatible)', () => {
  for (const page of ['index', 'support', 'privacy', 'brand', 'copyright', 'content-terms', 'artist-agreement', 'submit', 'artist', 'scenes', 'changelog', '404', 'admin/index']) {
    const html = readFileSync(new URL(`../dist/${page}.html`, import.meta.url), 'utf8');
    for (const tag of html.match(/<script[^>]*>/g) || [])
      assert.match(tag, /src="\/?[a-z0-9/-]+\.js(\?v=\d+)?"/, `${page}: inline or external script ${tag}`);
  }
});

test('brand monogram stays small', () => {
  assert.ok(statSync(new URL('../dist/assets/aether-monogram.png', import.meta.url)).size < 150 * 1024);
});
