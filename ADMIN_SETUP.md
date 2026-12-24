# Aether Observatory setup

The public marketing design stays unchanged. The new private dashboard is `/admin/`. The API uses Cloudflare Pages Functions and D1; static hosting alone is insufficient. Do not remove the Access middleware to bypass setup. Missing configuration denies access, including on pages.dev preview hosts.

## Cloudflare configuration

1. Create D1 database `aether-community`. Bind it to the Pages project as `DB` in production and a separate test database in preview. Apply `migrations/0001-community.sql` to the matching database using the Cloudflare dashboard SQL console or Wrangler. Later migrations (`0002` to `0007`) are applied the same way, in order, before the code that needs them is deployed. `0004-keeps.sql` (Aether 0.64) adds the `keeps` table used by Popular and the Artists view; until it is applied, those numbers read as zero. `0005-focus-point.sql` (Aether 0.64.3) adds two columns to `submissions` for the subject position; it must be applied before deploying, because new submissions write those columns. `0006-artist-access.sql` (Aether 0.64.10) adds `artist_links` and `artist_sessions` for the artist page (`artist.html`, sign-in by emailed link, needs `RESEND_API_KEY`) and `download_counts` for the anonymous download count; apply it before deploying. Until it is applied, downloads fall back to the usage-sharing numbers and artist sign-in fails. `0007-artist-agreement.sql` (11 December 2026) adds `agreement_version` to `submissions`, recording which Artist Agreement (`dist/artist-agreement.html`) the artist accepted; apply it before deploying, because new submissions write it. When the agreement text changes, publish it under a new version and change `AGREEMENT_VERSION` in `server/submissions.js` and `data-agreement` in `dist/submit.html` and `dist/artist.html` together.
2. In Zero Trust, create Access applications covering `aetherart.app/admin/*` and `aetherart.app/api/admin/*`, and equivalent preview paths if used. Restrict the allow policy to the owner's business identity `contact@aetherart.app`; no public bypass policy. Both paths must use the same Access audience (or a single app with both paths).
3. Set server environment variables `ACCESS_TEAM_DOMAIN` (your-team.cloudflareaccess.com, without https), `ACCESS_AUD`, and `ADMIN_EMAIL=contact@aetherart.app`. Set a random server secret `RATE_LIMIT_SALT`. Never put these in public JavaScript. Salt is not a client API key.
4. Deploy the Functions alongside `dist` from repository root. Test unauthenticated access, the authorized account, a different account, and the pages.dev hostname. `/api/admin/overview` must return 403 without a valid signed, unexpired identity assertion for the configured audience and email.
5. Optional verified sales: create an App Store Connect API key with Sales and Reports access. Store `ASC_PRIVATE_KEY` as a secret, plus `ASC_ISSUER_ID`, `ASC_KEY_ID`, `ASC_VENDOR_NUMBER`. No private key belongs in GitHub or the app. Dashboard shows Apple's requested daily report, not real-time proceeds; currencies remain separate. If no report exists it shows pending, not zero sales.

## Metrics and limitations

Inventory reads only published catalog entries, including their artist and category. The dashboard refreshes every minute while visible. Ratings are one current vote per random installation ID and wallpaper, editable by voting again. This is accountless abuse resistance, not proof of one human per vote. Protect public writes with Cloudflare WAF rate limits before public release; server minute limits also apply. Reinstalling can create another identifier.

Download metrics represent successful catalog downloads reported by opted-in installations, deduplicated by wallpaper, installation and UTC day. They are not total R2 requests. Day-7 retention counts return on day 7 since an installation's first observed active day, only for opted-in clients. No backfill exists for earlier beta activity. Local files are never tracked. Reports are private and have open/reviewing/resolved/dismissed states; moderation does not mutate R2 or the catalog.

Community data deletion removes the installation's ratings, reports and events. Operational request logs are managed separately by Cloudflare. Configure retention policies and abuse monitoring before launch. Update App Store privacy declarations for device/installation identifiers, product interaction and submitted user content; the old Data Not Collected declaration must not ship with this version.

Run `npm test` with Node 24. Tests use SQLite to exercise vote upserts, validation, reports, deletion, limits and access denial. Production Access, D1 and Apple credentials are not configured by these tests.

## Verified configuration — 2026-11-15

Zero Trust Free is active. The existing Pages Access application uses the Aether owner-only policy, allowing contact@aetherart.app. Preview dashboard sign-in and live catalog rendering were verified (49 entries: 45 static, 4 animated), including animated filtering and no browser console errors. Preview D1 is `aether-community-preview`; production D1 is `aether-community`; both were created with EU jurisdiction and the migration tables verified. They are bound separately as `DB`. Access issuer/audience/owner variables and separate private rate-limit salts are configured per environment. No credentials are committed.

Production admin destinations are `aetherart.app/admin`, `aetherart.app/api/admin`, and the corresponding paths on the base pages.dev hostname. Preview subdomains remain protected. The site is configured to fail closed. After production deployment, verify the owner dashboard and unauthenticated API denial again.

Apple sales reporting credentials remain unconfigured. Opt-in app activity starts with the new app version; no historical data was invented. Real codec coverage, Mac UI inspection and App Store privacy updates remain release checks in the app repository.

## Artist submissions — 2026-12-02

See `docs/ADR-0001-author-submissions.md`. Production bindings: `SUBMISSIONS` → R2 `aether-submissions` (private), `CATALOG` → R2 `aether-storage`. Migration `0002-submissions.sql` is applied to `aether-community` and `aether-community-preview`. Preview deployments have no R2 bindings, so they cannot publish. Email: Resend domain `aetherart.app` (Ireland region) is verified via `send`/`rsend` CNAMEs, `resend._domainkey` TXT and `_dmarc` (p=none); the owner adds the Pages secret `RESEND_API_KEY`. The publishing switch in the Observatory is **off** until the App Store Content Rights answer is updated.

## Take down and test publish — 20 December 2026

- **Take down** (Review › Live, or a tile in Library): removes the wallpaper from `catalog.json` (the previous catalog is backed up to `catalog-backups/` first), deletes artist files under `community/`, and optionally emails the artist the note you write. Aether's own wallpapers keep their files. The submission becomes `withdrawn` with its `published_at` kept, which the Observatory and the artist page show as "Taken down" / "Removed". No migration is needed.
- **Test publish** (Review › Pending): runs every publishing step on the real buckets without changing `catalog.json` or the submission. Files go to `community-test/`, and `catalog-test.json` gets the live catalog plus that entry (no released app reads it). The "now live" email goes to `ADMIN_EMAIL` as a preview marked [Test]. "Delete test files" removes `community-test/` and `catalog-test.json`.
- Emails are signed "Mohamed, Aether Engine" (`SIGNATURE` in `server/email.js`). The "now live" email shows the wallpaper's public preview; only https JPEGs on the catalog hosts are embedded.

## Artist accounts — 20 December 2026

- **Migration first:** apply `migrations/0008-artist-accounts.sql` to the production D1 (`aether-community`) before this deploys. It adds `artists` and `artist_codes`, an `artist_id` column on `submissions`, and creates an account for every email that has already sent art (with the name they used).
- "Submit your art" (`submit.html`) now offers **Sign Up / Log In** only. Both email a 6-digit code plus a link; there is no password. Logged-in artists land on `artist.html`, with tabs My Work, Submit Art, Profile and Account.
- Work sent from an account takes the name, email and website from the profile. Blocked accounts can't log in or send work.
- **Observatory › Artists › Artist accounts:** list of accounts with counts; Verify adds a badge; Block logs the artist out everywhere. The switch "Keep the quick form open" is the D1 setting `open_form` (missing = on). Turn it off to retire the old form without an account; the page then shows only Sign Up / Log In.
- Artists can ask for a published wallpaper to be removed; that emails `ADMIN_EMAIL` (the Artist Agreement promises removal within 14 days). Take it down from Review › Live.

## Security update — 23 December 2026

The rules are in `docs/SECURITY.md`. No migration is needed. Artists who are logged in when it deploys have to log in once more, because the cookie has a new name.

- **Email budget:** `EMAILS_PER_DAY` (optional Pages variable, default 100) is the Resend plan's daily allowance. Sign-in emails use at most 80% of it, and addresses without an account at most 50%, so review results and existing artists always get through. Raise it when the plan allows more.
- **Sign-in links** work once, and only in the browser that asked for them. The 6-digit code works in any browser.
- **Artist page › Account › Your devices:** logs the artist out everywhere.
- **Observatory › Review:** the large picture is the file the artist really sent. A warning appears if the browser can't show it or its size differs from what was declared. Work from the quick form is marked "not confirmed", because nobody proved the email address is theirs.
- **Cloudflare dashboard:** add a rate limiting rule on `/api/`, and keep the Access policy on preview and old deployment addresses, since those keep running the code they were built from.

## Clean files for supporters — 23 December 2026

Background and reasons: `docs/ADR-0004-clean-files-for-supporters.md`. No new bucket and no new secret is needed: private originals live in `aether-submissions` under `originals/`.

1. **Migration first:** apply `migrations/0009-clean-files.sql` to the production D1 (`aether-community`) before this deploys. Approving, publishing and the review list need its tables.
2. **Publishing:** stills get their watermarked copy in the browser when you approve them. For a video, run `Packaging/mark-wallpaper.swift` from the app repository on the Mac and choose the result under "Watermarked copy" before approving.
3. **Moving the existing catalog:** Observatory › Library › Clean files. Steps 1 and 2 change nothing public. Step 3 switches the live catalog (backed up to `catalog-backups/` first; until step 4, copying the backup back undoes it). Step 4 deletes the public originals and can't be undone. Afterwards purge the cache of `cdn.aetherart.app` (Cloudflare › Caching › Purge Everything), or cached originals stay reachable.
4. **Refunds:** in App Store Connect › App Information, set the App Store Server Notifications URL (version 2, production and sandbox) to `https://aetherart.app/api/apple/notifications`.
5. **Another app ID:** if the app is registered again under a new bundle or product ID, set the Pages variables `APP_BUNDLE_ID` and `APP_PRODUCT_ID`. Without them the current IDs count.
