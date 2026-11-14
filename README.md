# Aether Website

Official Aether Art website for Aether Engine. Static HTML, CSS and JavaScript, using the approved Aether Monogram identity.

## Cloudflare Pages
- Production branch: `main`
- Framework preset: None
- Build command: leave blank
- Build output directory: `dist`
- Root directory: repository root

Cloudflare deploys automatically after commits to main. No npm install, server, database or secret keys are required.

## Files
- `dist/index.html`: landing page and artwork showcase
- `dist/support.html`: help and beta information
- `dist/privacy.html`: privacy policy
- `dist/brand.html`: identity guide
- `dist/assets`: bundled artwork previews and monogram reference

## Local preview
Run `python3 -m http.server 8000 --directory dist`, then open http://localhost:8000.

The app is currently in beta. Replace the beta enquiry link with the approved App Store link when the public release is available. Update contact information after the custom-domain mailbox is configured and tested.

Copyright 2026 Mohamed Babiker. Artwork and branding are not licensed for redistribution.
