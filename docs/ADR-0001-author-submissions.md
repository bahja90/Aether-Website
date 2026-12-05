# ADR 0001 — Artist submissions

Status: accepted, 2 December 2026. Publishing switch: **off** until the App Store Content Rights answer is updated.

## Decision

Third-party artists submit wallpapers on `aetherart.app/submit.html`. The owner reviews them in the Observatory (`/admin/#submissions`). Approval publishes automatically into the same `catalog.json` that Aether Engine reads. Authors are credited by name and are not paid.

## Flow

1. **Form.** Name, email, optional https website, title, category (the app's list), up to 5 tags, an optional note for the reviewer, an AI-tools answer, the file, and a rights confirmation that links to the contribution terms. The browser computes the SHA-256 (incrementally, `dist/sha256.js`, so large files don't exhaust memory), pixel size, colour palette and a 1280 px JPEG preview, so the server never decodes media (Workers free plan CPU limit).
2. **Upload.** `POST /api/submissions` validates the metadata, opens an R2 multipart upload and returns a one-time token. The file goes to the private bucket `aether-submissions` in 50 MB parts (`PUT …/file?part=n`, retried by the browser up to 3 times). The preview goes up by `PUT …/thumbnail`. `POST …/complete` does three things:
   - joins the parts;
   - copies the joined file to its final key with R2's built-in SHA-256 check, which rejects damaged or tampered uploads without Worker CPU;
   - checks the file's magic bytes.

   It then marks the submission `pending`, emails the artist "received, waiting for review" and emails the owner a notice.
3. **Review.** The owner sees pending items with preview, video playback, all metadata and email delivery status. Title, artist name, category and tags can be corrected before deciding.
4. **Approve.** If publishing is on, the system:
   - copies the file and preview to `aether-storage/community/<slug>-<id>.<ext>` and `…-preview.jpg`;
   - backs up the old manifest to `catalog-backups/`;
   - checks the entry against the app's catalog validator;
   - writes the new `catalog.json` (`Cache-Control: max-age=60`);
   - emails the artist "your work is live";
   - deletes the staged copy.

   If publishing is off, the item waits as "Approved, waiting". Turning publishing on publishes everything that is waiting, 10 items per request; the admin page repeats until none remain.
5. **Refuse.** A dialog asks for the reason (5–2,000 characters). The artist receives it verbatim. The staged files are deleted and the record stays with status `refused`.

## Constraints and why

- **Asset URLs use `r2.dev`.** 0.54 trusts only that host. Switch to `cdn.aetherart.app` when 0.54 is retired (see `Packaging/R2_CATALOG.md` in the app repo). 0.55 fetches either host.
- **Resolution:** at least 3840 × 2160 (4K), landscape or portrait, for stills and videos (owner rule, 2 Dec 2026). Checked in the browser and on the server; the admin card shows 4K / 5K+ / 8K.
- **File size:** up to 2 GB per file since 5 December 2026 (owner's decision for Aether 0.64; the app accepts 2 GiB assets since 0.56). Aether 0.54 and 0.55 reject a catalog with any asset above 512 MiB, so publish files above 500 MB only once those versions are rarely used.
- **No paid services** (owner rule):
  - Pages Functions accept at most 100 MB per request on the free plan, so uploads are split into 50 MB parts.
  - Staging is capped at 3 GB and 100 open submissions, to stay inside R2's 10 GB free storage.
  - Each address can submit 5 times per day, on top of the existing per-minute rate limit.
- **Email uses Resend's free plan** (100 per day, 3,000 per month; sending pauses at the cap and never bills). Cloudflare Email Sending to arbitrary recipients needs Workers Paid. Without `RESEND_API_KEY`, everything still works and the admin shows "email not configured".
- **One invalid entry would hide the whole catalog in the app.** So `validateEntry` mirrors `RemoteWallpaperCatalog.validate`, and every publish keeps a backup. To roll back, copy a file from `catalog-backups/` over `catalog.json`.
- **Privacy:**
  - The artist's email is never put in the catalog.
  - The IP address is stored only as a salted hash, for the daily limit.
  - Upload tokens are stored hashed and cleared on completion.
  - Abandoned uploads are deleted after 24 hours.

## Configuration (Cloudflare Pages → aether-website → Settings)

| Binding / variable | Production value | Notes |
|---|---|---|
| R2 binding `SUBMISSIONS` | `aether-submissions` | Private bucket, no public access |
| R2 binding `CATALOG` | `aether-storage` | Public catalog bucket |
| Secret `RESEND_API_KEY` | from resend.com → API keys (Sending access, domain aetherart.app) | Owner pastes it; never committed |
| D1 migration | `migrations/0002-submissions.sql` | Run once on `aether-community` |

Preview deployments get no R2 bindings, so they cannot publish to the real catalog.

## Before turning publishing on

1. Update App Store Connect → App Information → Content Rights to say the app shows third-party content. Check the age rating questionnaire for user-generated content.
2. Make sure the privacy policy covers artist submissions. This is done in the same change.


Note (4 Dec 2026): the website and app now say "artist" instead of "author". Code, database columns and the catalog keep the `author` names.
