# Aether Observatory setup

The public marketing design stays unchanged. The new private dashboard is `/admin/`. The API uses Cloudflare Pages Functions and D1; static hosting alone is insufficient. Do not remove the Access middleware to bypass setup. Missing configuration denies access, including on pages.dev preview hosts.

## Cloudflare configuration

1. Create D1 database `aether-community`. Bind it to the Pages project as `DB` in production and a separate test database in preview. Apply `migrations/0001-community.sql` to the matching database using the Cloudflare dashboard SQL console or Wrangler.
2. In Zero Trust, create Access applications covering `aetherart.app/admin/*` and `aetherart.app/api/admin/*`, and equivalent preview paths if used. Restrict the allow policy to the owner's business identity `contact@aetherart.app`; no public bypass policy. Both paths must use the same Access audience (or a single app with both paths).
3. Set server environment variables `ACCESS_TEAM_DOMAIN` (your-team.cloudflareaccess.com, without https), `ACCESS_AUD`, and `ADMIN_EMAIL=contact@aetherart.app`. Set a random server secret `RATE_LIMIT_SALT`. Never put these in public JavaScript. Salt is not a client API key.
4. Deploy the Functions alongside `dist` from repository root. Test unauthenticated access, the authorized account, a different account, and the pages.dev hostname. `/api/admin/overview` must return 403 without a valid signed, unexpired identity assertion for the configured audience and email.
5. Optional verified sales: create an App Store Connect API key with Sales and Reports access. Store `ASC_PRIVATE_KEY` as a secret, plus `ASC_ISSUER_ID`, `ASC_KEY_ID`, `ASC_VENDOR_NUMBER`. No private key belongs in GitHub or the app. Dashboard shows Apple's requested daily report, not real-time proceeds; currencies remain separate. If no report exists it shows pending, not zero sales.

## Metrics and limitations

Inventory reads only published catalog entries, including their author and category. The dashboard refreshes every minute while visible. Ratings are one current vote per random installation ID and wallpaper, editable by voting again. This is accountless abuse resistance, not proof of one human per vote. Protect public writes with Cloudflare WAF rate limits before public release; server minute limits also apply. Reinstalling can create another identifier.

Download metrics represent successful catalog downloads reported by opted-in installations, deduplicated by wallpaper, installation and UTC day. They are not total R2 requests. Day-7 retention counts return on day 7 since an installation's first observed active day, only for opted-in clients. No backfill exists for earlier beta activity. Local files are never tracked. Reports are private and have open/reviewing/resolved/dismissed states; moderation does not mutate R2 or the catalog.

Community data deletion removes the installation's ratings, reports and events. Operational request logs are managed separately by Cloudflare. Configure retention policies and abuse monitoring before launch. Update App Store privacy declarations for device/installation identifiers, product interaction and submitted user content; the old Data Not Collected declaration must not ship with this version.

Run `npm test` with Node 24. Tests use SQLite to exercise vote upserts, validation, reports, deletion, limits and access denial. Production Access, D1 and Apple credentials are not configured by these tests.
