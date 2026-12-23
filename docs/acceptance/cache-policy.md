# The cache policy and its header pair (spec, section 6 "Cache")

FD 13 asks each public page twice and expects `DYNAMIC` or `BYPASS`. It checks stale serving on the matrix export. The web serves the pages and fingerprinted files. labd serves the exports, install scripts and deletion confirmation.

## What the origins send

| Answer | Headers |
|---|---|
| A public export, read (`GET`, `HEAD`) without cookies or `Authorization`, answered 200 and setting no cookie | `Cache-Control: public, max-age=0` and `Cloudflare-CDN-Cache-Control: max-age=60, stale-while-revalidate=86400, stale-if-error=86400` |
| A web page or an export requested with any cookie | `Cache-Control: private, no-store` (the web may add other directives) |
| A fingerprinted file under `/_next/static/` | `Cache-Control: public, max-age=31536000, immutable` |
| `/install`, `/install/lab` | `Cache-Control: public, max-age=300` |
| An artifact | `Cache-Control: private` |
| Other API answers, `/join`, deletion links, errors and forwards on the Alias | `Cache-Control: no-store` |

## Why this pair

The browser's copy expires immediately. The CDN-only header gives the edge a fresh export for 60 seconds and lets it serve a stale copy for up to a day during refresh or an origin error. Only a successful read gets the pair, so an error cannot replace a good export. The edge takes the lifetime from the origin.

## The guard

The edge makes only the eleven exports and two install scripts eligible alongside static files. It bypasses requests with `Authorization` and retains the old cookie check for rollback. labd checks for **any** `Cookie` header before giving an export the public pair. It also withholds the pair on `Authorization` or `Set-Cookie`. The path lists in `internal/server/edge.go` and `scripts/cloud/edge.json` are checked against each other.

## Earlier measurements before the switch

FD 13 through the real edge on 2026-11-16 found two things labd's headers alone do not hold. A public page asked for with a Lab token was a `HIT`: the edge keeps a page by the request's path and cookie, and an `Authorization` header is neither. And every public page reached the browser as `public, max-age=14400`: the zone's Browser Cache TTL was Cloudflare's default of four hours, which rewrites a lower `max-age`. So the zone script now sets Browser Cache TTL to Respect Existing Headers (0), the first cache rule also leaves out a request with an `Authorization` header, and a third rule, the last, bypasses cache for any request with an `Authorization` header or the session cookie, on every path. Cloudflare applies every cache rule that matches, a later one over an earlier one, so the third wins wherever it matches.

## What was run, 2026-11-15

`go test ./internal/server -run 'Kept|Cacheable|Policy|HeaderPair|CacheRules'` and `go test ./internal/cloudtest` on the M4 Pro: every public page and export of a lab holding the old site's production reports, by `GET` and `HEAD`, in Preview and out of it, carries the pair; the same paths with a session, with a cookie labd does not know, and with a Lab token do not; no route under `/api/` but an export, no error, no forward on the Alias, `/status`, the deletion link and sign-in ever do.

Not shown here, and owed by FD 13 (slice 51): that Cloudflare on the Free plan honours the pair as its documentation says. To record: `cf-cache-status` for a signed-out public page (`MISS`, then `HIT`, then `UPDATING` after 60 s), for an export, for the same page with the session cookie (never `HIT`), for `/api/auth` (never `HIT`), and for a fingerprinted file (`HIT`). If the page is never served stale, the pair is what to change, in `internal/server/edge.go`; this file and its test follow.
