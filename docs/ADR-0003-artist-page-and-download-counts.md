# ADR 0003: An artist page with emailed sign-in links, and anonymous download counts

Date: 5 December 2026. Status: accepted by the owner (plan `Docs/plans/artist-dashboard.md` in the app repository; choices made the same day: email sign-in links, count every download).

## Context

Artists had no way to follow their own work: the only numbers were a weekly email sent by hand from the admin, with downloads and keeps counted only from installations that share usage (off by default). Submission status and ratings were not visible to them at all.

## Decision

- `artist.html` shows an artist every submission (status, the reviewer's reason when not accepted, withdraw while in review) and, per published wallpaper, downloads (all time, last 30 days, 12 weekly bars), keeps and ratings.
- Sign-in is a one-time link emailed to the address used for submissions (15 minutes, single use), then a 30-day HTTP-only, Secure, SameSite=Strict cookie scoped to `/api/artist`. Links and sessions are stored only as SHA-256 hashes. The sign-in form answers the same for every address and emails only addresses with submissions; at most 3 links per address per hour and 5 requests per network per minute.
- The app (0.64.10+) reports every finished download with the wallpaper ID only, to `POST /api/downloads`. The server counts it per wallpaper and day (`download_counts`), once per network, wallpaper and day using a keyed IP hash that expires after two days. No installation identifier is involved. Download totals use the larger of this count and the older usage-sharing count, per wallpaper.

## Consequences

- Migration `0006-artist-access.sql`; the privacy policy describes the count and the sign-in. App privacy: the app already declares Product Interaction in `PrivacyInfo.xcprivacy` (for the opt-in usage records); the owner confirms the App Store Connect answers list it before 0.64 is submitted.
- Sign-in depends on Resend (`RESEND_API_KEY`); its free plan stops sending at its limits and does not bill.
- No new Cloudflare service.
