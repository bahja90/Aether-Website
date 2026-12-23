# Aether Website

Official Aether Art website for Aether Engine. Static HTML, CSS and JavaScript, using the approved Aether Monogram identity.

## Cloudflare Pages
- Production branch: `main`
- Framework preset: None
- Build command: leave blank
- Build output directory: `dist`
- Root directory: repository root

Cloudflare deploys production after commits to main. The public pages are static. The private `/admin/` dashboard and community API require Pages Functions, a D1 database and Cloudflare Access; follow [ADMIN_SETUP.md](ADMIN_SETUP.md) before deploying this update. Keep preview databases separate from production.

## Files
- `dist/index.html`: landing page and artwork showcase
- `dist/support.html`: help and beta information
- `dist/privacy.html`: privacy policy
- `dist/brand.html`: identity guide
- `dist/assets`: bundled artwork previews and monogram reference

## Security
Every change follows [docs/SECURITY.md](docs/SECURITY.md).

`dist/_headers` sets HSTS, a strict Content-Security-Policy (our own scripts and styles only; inline style attributes allowed; Trusted Types), `X-Frame-Options: DENY`, a Permissions-Policy and one-week caching for `/assets/*`. Adding an external script, font, image host or API origin requires updating the CSP; `tests/headers.test.js` enforces this.

## Checks
Run `npm test` with Node 24. `tests/security.test.js` runs attacks against the real handlers. Static preview does not run the protected API.

## Local preview
Run `python3 -m http.server 8000 --directory dist`, then open http://localhost:8000.

The app is currently in beta. Replace the beta enquiry link with the approved App Store link when the public release is available. Business contact: contact@aetherart.app.

Copyright 2026 Mohamed Babiker. Artwork and branding are not licensed for redistribution.



## Creator rights and reporting workflow

- Public policy: /copyright.html; content/contribution terms: /content-terms.html. Linked from the public footer and support page.
- Existing app/API reason: Copyright or ownership. Reports remain private in the protected admin dashboard; rights holders may also email contact@aetherart.app without installing the app.
- Creator intake is manual. No public upload feature, automatic licence acceptance, registered DMCA-agent status or statutory safe-harbour status is claimed.
- Obtain a recorded permission covering the identified work and proposed uses before publication; do not mark rights cleared based only on a contributor attestation, AI generation, neutral naming or free access.
- Review complaints, document evidence and decisions, restrict future distribution when appropriate, and assess a response before restoring content.
- Policy and privacy text describe the workflow; they do not establish rights in the current catalog or resolve Apple's declaration.
- No new service, payment provider or paid infrastructure is introduced.

## Share previews
Public pages carry Open Graph and Twitter Card tags pointing at `dist/assets/og-image.png` (1200×630). The image is drawn from the homepage's own hero code: edit `tools/og/og-image.html`, then run `node tools/og/render.mjs` (needs Playwright with Chromium). `tests/share-preview.test.js` checks the tags and the image size.
