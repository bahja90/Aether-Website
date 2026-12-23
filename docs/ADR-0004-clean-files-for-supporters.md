# ADR 0004: clean files only for supporters

Status: accepted. Date: 23 December 2026. The owner approved the plan and the build on that day; going live and deleting public originals each need a separate OK.

## Context

The catalog's originals were public files and the app drew the watermark on top. Whoever had the address had the clean picture.

## Decision

- **Public storage holds watermarked copies**, at the same resolution, with the mark inside the picture. In `catalog.json`, `remoteAsset.url`, `sha256` and `byteCount` describe that copy. A new key, `remoteAsset.clean` (`sha256`, `byteCount`, `extension`), describes the original. Older app versions ignore it.
- **Originals are private** in the submissions bucket, under `originals/<wallpaper id>/<sha256>`.
- **`POST /api/clean/pass`** takes the transaction that Apple signed (StoreKit's JWS), checks it and returns a pass for one hour. **`GET /api/clean/<wallpaper id>`** streams the original for that pass and supports resuming.
- **`POST /api/apple/notifications`** receives App Store Server Notifications (version 2). A refund or the end of family sharing blocks the purchase; a reversed refund allows it again.
- **Limits per purchase and day:** 150 clean downloads; sandbox purchases (App Review, TestFlight) 60, and 600 for all of them together.
- **The mark** is drawn by the Observatory (stills) or a script on the owner's Mac (videos). It sits 8% from the left and 10% from the bottom, so a Mac's crop and the Dock don't cover it.

## Alternatives

- Marking pictures on the server: Workers can't decode a 5504 × 3072 picture within the free plan's memory and time.
- Signed public addresses: they can be passed on, and the bucket would need S3 keys.
- Asking Apple's server API for each purchase: needs a key, adds a dependency for every download, and the signed record already proves the purchase.
- An npm library for certificates: `docs/SECURITY.md` rules out dependencies. `server/apple.js` reads only the fields it needs, follows the rules of Apple's open-source library and is tested with Apple's real certificates.

## Consequences

- Checking a purchase takes about 2.5 ms of processor time in Node, against the free plan's 10 ms. UNVERIFIED on Cloudflare itself until it is deployed.
- A certificate that Apple withdraws early is not noticed (no online check); the dates, the markers and the pinned root still apply.
- A real purchase and refund have not been tested. That needs the owner's Apple Developer account, and the app isn't released before it.
- Someone who already has an original keeps it, and a supporter can still pass files on.
