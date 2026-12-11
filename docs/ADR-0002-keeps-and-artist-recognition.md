# ADR 0002: Keeps, artist recognition and a Featured Artist (Aether 0.64)

Status: accepted, 5 December 2026 (owner approved the Popular-by-keeps plan and artist recognition for 0.64). Not deployed: goes live together with Aether 0.64, on the owner's go-ahead.

## Decisions

- **Keeps.** `POST /api/keeps {wallpaperID}` stores one row per installation per published wallpaper (`migrations/0004-keeps.sql`, additive). The app sends it once, after a wallpaper has been on screen for 24 hours in total, and only with Share Anonymous Usage on. `GET /api/ratings` returns `keeps: [{id, count}]` beside `ratings`; older apps ignore it. "Delete my participation" removes the rows. The privacy policy says so (updated 5 December 2026).
- **Artists view (Observatory).** `GET /api/admin/artists` lists published artists (from `submissions`) with downloads and keeps per wallpaper. Library tiles show "Kept" and can sort by it.
- **Emailing artists.** `POST /api/admin/artists/email` sends each published artist one email with their numbers, through the existing Resend setup (free plan; sending pauses at the cap and never bills). It runs only when the owner presses the button, at most once a week (`settings.artists_emailed_at`).
- **Featured Artist.** `PUT /api/admin/settings/featured-artist {name}` stores the chosen artist (`settings.featured_artist`); it must have published work. `GET /api/featured-artist` returns their name, website and up to six wallpapers; the homepage section stays hidden otherwise. Thumbnails come through `GET /api/catalog-thumbnail/<id>`, a same-origin copy of catalog previews (only catalog hosts, only JPEG), so the page CSP stays `img-src 'self'`.
- **Upload size.** Submissions may be up to 2 GB (owner's decision, 5 December 2026). Aether 0.54 and 0.55 reject a catalog with any asset above 512 MiB, so files above 500 MB should be published only once those versions are rarely used. Larger files also use more R2 storage; the free R2 allowance is 10 GB (UNVERIFIED against the current bucket size).

## Consequences

- Popular in the app can rank by what people keep. Numbers include only opted-in installations and say so wherever they are shown.
- No new secrets, no new paid services.
