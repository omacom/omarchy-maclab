# The lab's new web and the Docs address

This plan replaces the lab's web pages with a Next.js app, adds the Docs address (`docs.omarchy-mac.org`), and retires what is left of the Rails site. ADR 0007 records the decision; `docs/design/DESIGN.md` is the design. Nothing here is built yet; each ticket below is its own pull request.

## What the owner decided (2026-12-13 to 2026-12-17)

| # | Decision |
|---|---|
| D1 | The Go web layer and everything Rails go. labd stays as the headless controller and API; Next.js renders every page. |
| D2 | Next.js (App Router), React 19, TypeScript, Tailwind v4, shadcn/ui, TanStack Query for live data. It runs on the mini, behind the existing tunnel, with no edge cache for pages. |
| D3 | The six kinds of viewer and GitHub sign-in stay exactly as they are; labd stays the only judge of who may see or do what. |
| D4 | Every capability stays. The navigation is rebuilt around tasks, not copied page for page. |
| D5 | All at once: the whole new web is built and tried side by side, then the lab switches in one step. |
| D6 | Desktop first; on a phone a person can see status, follow a job and ask for a Hard reset. |
| D7 | ⌘K palette, keyboard use of tables, live updates on every page, filters kept in the URL, undo toasts where safe, ask-twice for risky actions. |
| D8 | Docs are for contributors and Maintainers: HTML pages in this repository under `docs/site/`, laid out by the same web, live about 2 minutes after merge, never behind the full CI or a Lab release. No CMS and no in-browser editor for now. |
| D9 | Design: "Chartreuse Spectrum", dark only, delicate (Geist, hairlines, 6 px radii), a colour per Mac, tinted panels and soft glow. Performance is shown as charts, each with a table view. |
| D10 | Rails goes first and quickly; everything it held is shown to be in the lab. |
| D11 | The first checkpoint is the theme plus Fleet, a job and Performance, live for review; no separate mockup round. |
| D12 | `docs/` (ADRs, spec, history, acceptance) stays Markdown in the repository; the Docs address links to it. |

Three answers were adjusted to fit rules already in this repository, for the owner to confirm:

- **The side-by-side week runs at `/next` on the Lab address, gated by the lab's own sign-in to M team and up**, not at a second hostname behind Cloudflare Access. ADR 0005 makes the lab's sign-in the only gate, and `next.lab.omarchy-mac.org` falls outside the Free plan's certificate.
- **The Rails dump follows cutover steps 21 and 29**: checked, then deleted after Confirmed, never kept in the long-term backup, because the terms keep no copy of the lab's data past six months.
- **End-to-end tests run against a real labd on loopback with seeded data**, as the cutover tests already do, not a fake labd.

## Shape

```
One Cloudflare tunnel (ADR 0005). cloudflared routes by hostname and path, never by method.

lab.omarchy-mac.org
  to labd (unix:/var/lab/run/labd.sock, as today):
    /api/*  /auth/*  /sign-in  /sign-in/*  /sign-out  /join  /install  /install/*  /healthz
    /reports/*   (the old-site links, kept whole in labd: see "Old report links")
  to the web (unix:/var/lab-web/web/web.sock): every other path
docs.omarchy-mac.org   to the web, every path
maclab.omarchy.org     to labd, which answers 421 to API calls and 308s the rest, as today

web (Node, its own launchd job and user)
  reads labd over unix:/var/lab-web/run/labd.sock (GET only), forwarding the session cookie and the caller's address
  the browser writes straight to labd's /api with the session cookie and X-CSRF-Token
  the browser follows /api/stream (SSE) straight from labd
  docs pages are read from /var/lab-web/docs/current/
```

- `web/` is one Next.js app serving both addresses, chosen by host. pnpm, no monorepo tooling.
- Writes never pass through Node; labd's same-origin and CSRF checks stay as they are. The browser gets its CSRF token and the actions it may take from a new `GET /api/session` (no-store, private, Lab address only).
- labd stops treating every Unix connection as the tunnel (`listen.go`): each listener is named. The tunnel's socket keeps `CF-Connecting-IP`; the web's socket accepts only `X-Lab-Client-IP`, overwritten by the web from the tunnel's header, and nothing else forwarded.
- labd treats a request on the web's socket as one for the Lab address over HTTPS, as it treats the tunnel's (`edge.go` host and scheme checks, `signin.go`'s secure cookie). The web only reads there; every write comes from the browser through the tunnel, so the same-origin check sees the browser's own `Origin`.
- The web runs as its own user, `_labweb`. `/var/lab` stays 0700. A new `/var/lab-web` (root, 0755) holds:
  - `run/`: labd's user, group `_labweb`, 0750. labd makes `labd.sock` there, 0660.
  - `web/`: `_labweb`, group `lab`, 0750. The web makes `web.sock` there, 0660. `cloudflared` keeps running as `lab:lab`, as `deploy/org.omarchy-mac.lab.cloudflared.plist` has it, so it can reach the socket and nothing new is granted.
  - `docs/`: labd writes, group `_labweb` reads, 0750.

  The web cannot read `/var/lab/data` or secrets.
- Next's standalone output cannot run under a custom server. So the release carries the web's production build and its production dependencies, made with `pnpm --filter ./web deploy --prod dist/web` from a root `pnpm-workspace.yaml` that lists `web`, plus a small custom server, `web/server.mjs`, that listens on the Unix socket. `release/check.sh` bounds its size.
- The Docs address never sees the lab's session: its pages need no sign-in, and the cookie is host-only on the Lab address.

### Old report links

`/reports/*` stays in labd:
- `GET /reports/{id}` answers 404 itself for an unknown or deleted report, or a Hidden one to anyone but a Maintainer, as today. Otherwise it answers 303 to the web's report page, `/results/reports/{id}`, which keeps the same rule through labd's API. `release/smoke.sh` keeps its 404 checks and follows the 303 to check the page. Like every page, the report page needs the web.
- `GET /reports/{id}/deletion?token=…` and its `POST /reports/{id}` stay labd's own small pages, `no-store` and `no-referrer`, the token only in the form body, the wrong token a 404. They move out of `internal/web` into `internal/linkpages` with the theme's CSS, so deleting a report never depends on Node, the one link that must work while the web is down.

## Navigation

The top bar has Lab | Docs, the sections below, ⌘K search and the person's menu. What a viewer cannot reach is not shown; labd's 404 and sign-in redirects stay.

| Section | Replaces today's | Who |
|---|---|---|
| Home | `/` (install, what the lab is) | anyone |
| Fleet | `/macs`, `/macs/{name}`, `/my-macs*` (with a Volunteer deleting their Mac's records), `/boot`, live screen and logs, a Volunteer's macOS set-up | M team and up; a Volunteer sees their own Macs and who holds a Lease on them until when (spec "Records"). Done stays a Maintainer's or the lending Volunteer's (`mayHands`); a Compare's Publish stays Maintainers' |
| Jobs | `/jobs` (list: M team and up), `/jobs/{id}` (scoped as today) | as today |
| Results | `/matrix`, `/models*`, `/features*`, `/gaps`, `/aurora`, `/reports*` (with Maintainers' show and delete), `/data`; `/compares*` | anyone; published Compares to anyone, the rest Maintainers |
| Performance | `/performance*` | anyone, by Configuration with matched macOS results and coverage (spec "Performance"); per-Mac charts M team and up |
| Builds & Releases | `/builds`, `/builds/sets`, `/candidates*`, `/releases` | as today per page |
| People & Access | `/people`, `/me`, `/lend`, `/lend/confirm`, changed-terms acceptance | as today per page |
| Status | `/status`, `/terms` | anyone |

Charts (D9):
- **Public:** performance trends per Configuration and cores, benchmark comparison across kernels with deltas, the results matrix as a heatmap.
- **M team and up:** boot latency per Mac over time, a fleet timeline of busy, idle, Needs hands and recovering.
- Each chart has a "table" toggle.

Live (D7):
- Viewers whom labd streams to follow `/api/stream` and refetch on reconnect.
- Every viewer's page also refetches every 60 s while visible, because labd may drop an event without dropping the stream.
- Viewers labd does not stream to get only the 60 s refresh: signed out (`/api/stream` answers 401) or signed in with no role (403).

## Phases

### Phase 0: Rails retired (days, before anything else)

The lab is Live; cutover steps 26 to 30 and the Rails code remain.

0.1 **Migration record.** Reconciled offline, on the mini. The sources are the step-21 dump, the step-22 import's own output (its three acceptance checks and row counts) and `reports.db` and `labd.db` today. The expected counts come from the final import, not the rehearsal. Every row is accounted for:
- **Reports:** each dumped report is either in `reports.db` or deleted since, by its link or by a Maintainer, as the lab's own records show. A report still there has:
  - the same body hash
  - the same hidden mark and verification state
  - the same deletion-link digest
  - the same stored machine id

  Rails kept no public keys, so machine ids are compared, not recomputed. One is recomputed from a Lab-owned Mac's known key, as a check of the method.
- **Testers and tester bindings** match, apart from changes the lab's records show.
- **Sign-ins and people:** the carried Mac sign-ins in `reports.db` and the carried people in `labd.db` match the final import's counts, and later changes are accounted for.
- **Hide and show:** a hidden mark that differs from the dump is explained by a Maintainer's later hide or show in the lab's records.

There is no re-import: `labd import` refuses a store that holds data, and that refusal stays. A gap stops the phase and goes to the owner. The result is written to `docs/acceptance/DATE-final-import.md`, counts and ids only.

0.2 **Steps 26 and 27 checked**, then **Confirmed** (step 28):
- **Check 2 ("the old install line installs 0.2.0")** was true only on opening day: the install lines now serve the latest Lab release. Its proof is a recorded opening-day install. Where no such record exists, the owner says so in the dated line rather than the check being faked; the link half of check 2 runs live. `scripts/cutover/confirmed` (which fails today when the latest release is past 0.2.0) and `scripts/cutover/day`'s use of it change to take that recorded proof or the owner's stated exception, and the exception is noted beside spec "The Confirmed checklist".
- **Checks 1 and 2** run with `--run --mini … --old-links …`.
- **Checks 1 to 5, in full,** as the spec lists them:
  - **check 1:** the smoke script
  - **check 2:** old report and deletion links through the old name
  - **check 3:** production sign-in and the 14 on People
  - **check 4:** each Lab-owned Mac signed in, with a Verified run from each
  - **check 5:** one backup by hand, restored; the daily summary sent once by hand; the Dead-man switch green since opening

  Checks 3 to 5 are the owner's to confirm, from the lab's records and opening-day evidence.
- The owner writes the dated line.
- **Retention:** the dump's deletion (step 29) falls within six months of the import.

0.3 **Code out**, after a green `scripts/parity-gate` run is recorded in `docs/acceptance/`. In one pull request, these go:
- `site/` and `scripts/parity-gate`
- `internal/repotest/paritygate_test.go` and `internal/server/page_parity_test.go`
- the parity lines in `scripts/ci-local`
- the `site` and "Rails reference" CI jobs
- the lines in AGENTS.md and README.md that name `site/`

`cmd/labd/import.go`, `internal/oldsite` and their committed-SQL tests stay as long as the importer does. They move from the Rails job to a small PostgreSQL job of their own. `internal/repotest/layout_test.go`, `.github/scripts/labd-smoke.sh` and `release/smoke-local.sh` lose their `site/` and Rails-page expectations in the same pull request.

0.4 **Steps 29 and 30, the owner's:**
- The Railway project and the dump on the mini are deleted.
- The old repository gets its `LICENSE`, its README line and description pointing at the new repository and site, and loses its signing secret. Then it is archived.

A session prepares these and asks; it deletes nothing itself.

Gate: the acceptance record matches, Confirmed is written, `site/` is gone and CI is green.

### Phase 1: rules and a headless labd

1.0 **Rules first.**
- AGENTS.md ("No … Node build chain"), and spec sections 2 (stack), 5 (labd's listeners, "The interface", signed-out pages), 6 ("Cache", "The tunnel") and 11 (the release) are rewritten to match ADR 0007.
- No Node code lands before this.

1.1 **Lift what Macs and links depend on out of `internal/web`.**
- Roles go to their own package, and the terms text to `internal/terms`.
- The terms must stay byte for byte with the same digest, because a changed digest stops Volunteers' jobs and Leases.
- The report-deletion pages go to `internal/linkpages`.
- `release/build.sh`, `release/check.sh` and `internal/repotest/layout_test.go` follow the move. A test pins the digest.

1.2 **Contract.**
- `api/openapi.yaml` covers every route the web calls.
- A Go test compares it with the route table and the `internal/api` types.
- `web/` generates its types from it.

1.3 **Missing JSON**, for what is form-only today:
- People and roles
- `/me` tokens and sessions
- Requests to lend and their confirmation
- a Volunteer's pause, limit and leave
- hiding reports
- Macs by Chip
- Releases and `/status`
- changed-terms acceptance
- a Maintainer's show and delete of a report, and a Volunteer's deletion of their Mac's lab-published reports from its current enrollment, as `page_my_macs.go` limits it today
- a Volunteer's macOS set-up

Existing endpoints, such as verdicts, are reused, not duplicated. Each keeps its form's access rule and ask-twice step. Also `GET /api/session`.

1.4 **Named listeners.**
- The web's socket and its rules above, tested like the tunnel's socket.
- `scripts/mini/setup` creates `_labweb` and `/var/lab-web`.
- `scripts/mini/edge-facts` and its gate count the sockets by name, no longer "one socket".

1.5 **Docs fetch.** `POST /api/docs/hook`:
- **Checks before anything else:** GitHub's HMAC, the exact repository and `refs/heads/main`, and a delivery id never seen before (kept for 7 days). It answers 202 at once.
- **Fetch:** in the background it downloads that commit's tarball (the repository is public).
- **Publish only forward:** fetches run one at a time; just before the swap the commit must still have the current one as its ancestor, or it is dropped.
- **Bounded extraction:** only `docs/site/`, regular files only, no links, no `..`, at most 20 MB and 2,000 files. It goes to `/var/lab-web/docs/<sha>/` and `current` is swapped atomically. The last 5 are kept.
- **By hand:** `lab docs sync` does the same for the owner.

Gate: rules merged, the terms digest unchanged, the contract test passing, every page's data reachable as JSON, and the docs hook passing replay, wrong-ref, traversal and size tests against `bin/fake-github`.

### Phase 2: the web, first checkpoint (D11)

2.1 **Skeleton.**
- `web/` with Next.js, pnpm and a frozen lockfile.
- The theme from `DESIGN.md` as Tailwind v4 CSS variables, and shadcn components restyled once.
- Geist fonts served by the web itself.
- A Content Security Policy with a per-request nonce, so pages render on request.

2.2 **Shipping.**
- **Two builds in the Lab release:** `web-next`, with `basePath=/next`, for the Lab address during the side-by-side week, and `web`, with no basePath, for the Docs address and, after the switch, the Lab address. Each comes with its static assets and `server.mjs`.
- **Node:** a Node binary pinned by version and SHA-256 (`release/node-pin`, the current LTS).
- **On the mini:** `deploy/org.omarchy-mac.lab.web.plist`. `scripts/mini/deploy` switches labd and the web together, checks the web's health, and rolls both back on failure. The dead-man switch and `scripts/mini/check` watch the web.
- **Release check:** `release/check.sh` checks that the Darwin bundle starts, on a macOS runner in `release.yml` and in a macOS job in `tests.yml`. The Linux runners cannot start it.

2.3 **Tunnel.**
- `deploy/cloudflared.yml` gets the path rules above, `/next` → `web-next`, and the Docs address → `web`. Every other page path still goes to labd.
- DNS for the Docs address goes through `scripts/cloud/tunnel.sh`.
- `internal/minitest/tunnel_test.go` follows.

2.4 **Shell and three screens.**
- The top bar, ⌘K, live connection and the person's menu.
- Fleet, with the job side panel, live log and screen.
- A job page.
- Performance, public and M-team views.

Checkpoint: the owner reviews these at `lab.omarchy-mac.org/next`; the design is corrected before the rest is built.

### Phase 3: every page

3.1 Results (matrix heatmap, models, features, gaps, Aurora, reports with the deletion confirmation, compares, data).
3.2 Builds & Releases (builds, sets, candidates, releases, the boot flow).
3.3 People & Access (people, `/me`, lend and its confirmation, changed terms, My Macs and macOS set-up, the join and install pages' human text).
3.4 Home, Status, terms, sign-in states, 404 and Dark pages.
3.5 Phone widths for Fleet, a job and Hard reset (D6); keyboard and ⌘K actions everywhere (D7).

Tickets in 3.x touch separate routes and can run in parallel.

### Phase 4: the Docs address

4.1 **Layout.** The docs shell from `DESIGN.md`:
- a sidebar from the folders (`docs/site/<section>/<page>.html`, order and titles in `docs/site/nav.json`)
- breadcrumbs and an "On this page" list from the headings
- previous and next links, and the last-updated date from the commit
- search built from the pages
- links to `docs/` files on GitHub where a page cites an ADR or the spec (D12)

4.2 **Rendering.** Each page is an HTML article body run through an allowlist sanitiser:
- **Removed:** scripts, inline handlers, iframes, forms and styles.
- **Links:** `http(s)` and relative only.
- **Custom elements:** a small set gives callouts, code blocks with copy, and charts from inline JSON checked against a schema.

4.3 **Fast lane.**
- **Docs-only pull requests:** `changes` in `tests.yml` gates every job, including those that run unconditionally today, so a docs-only pull request runs only `docs-check`. It checks valid HTML, links, nav entries, the chart schema, and that no page holds an IP address, hostname, token-like string or e-mail. `CI result` is green in under a minute.
- **No release:** `release.yml` gets `paths-ignore: docs/site/**`, so a docs-only merge makes no Lab release.
- **Publishing:** the GitHub webhook points at the docs hook.

4.4 **Seed.** About 20 pages from what exists: the lab README, lab test, the Builder, the deployment runbook, hardware validation, the new-install checklist, the power ladder, kernel lanes, encrypted Macs and the glossary. Agents write them as pull requests for the owner to merge. Drafts are open pull requests; `pnpm docs` shows them locally.

Gate: a docs-only pull request is live within 2 minutes of merge, with no Lab release; a page with `<script>` or a `javascript:` link renders without it.

### Phase 5: side by side, then the switch (D5)

5.1 **Side-by-side week.** A week of daily use at `/next` by the owner and the M team, with a list of what is wrong. Tests cover URL filters, undo and the D12 links.

5.2 **Before the switch.** The edge's page-cache rules in `scripts/cloud/edge.json` are turned off (assets stay cached), and the change is checked.

5.3 **The switch.** One Lab release whose `cloudflared.yml` sends every page path of the Lab address to `web`.
- **Rollback:** the previous Lab release, which still has the Go pages.
- **Deploy before the switch:** `scripts/mini/deploy` gains `--rollback VERSION`. It holds any version it rolled back from, whether the owner asked or a failed health check did, so auto-deploy does not take it again until the owner clears the hold.

5.4 **After.** In the next release:
- `internal/web/`, the page handlers and their tests, and `web-next` are deleted.
- `.github/scripts/labd-smoke.sh`, `release/smoke-local.sh` and `internal/repotest/layout_test.go` check the web's pages and assets instead of labd's templates and static files.
- Spec section 9 ("What a visitor sees") is updated to the new pages.

## Tests

- **`web/` alone:** typecheck, lint, and unit tests for formatting and chart data.
- **Report deletion without Node:** in CI and `--local`, a deletion link is opened and used with the web stopped.
- **End to end:** Playwright against a labd on loopback with seeded data and `bin/fake-github` sign-in, for each kind of viewer. It covers what is shown and hidden, every write with its ask-twice step, live updates and reconnects, and the refresh for signed-out viewers. axe checks every page.
- **On the mini after each Deploy:** both addresses answer, a signed-out page renders, a docs page renders, and SSE connects. Where the Alias is provisioned (`edge.json`), it still answers 421 and 308.
- **CI:** a `web` job in `tests.yml` when `web/`, `api/`, `pnpm-workspace.yaml` or `pnpm-lock.yaml` changes; `scripts/ci-local` runs it.
- **Review:** designs and code are reviewed before merge, as for the rest of the lab.

## Risks

- **Two processes instead of one.** A down web means no pages, but Macs, `lab`, MCP, exports and report deletion links keep working through labd. The dead-man switch covers it.
- **Contract drift** between labd and the web. The contract test and generated types catch it in CI.
- **Node on the mini** brings a new supply chain. Node is pinned by hash, the lockfile is frozen, the release carries only the production builds and their production dependencies, and the web runs as a user that cannot read the lab's data or secrets.
- **Docs bypass the signed release.** Bounded by the HMAC, the delivery id, the `main` and ancestry checks, the bounded extraction, the sanitiser and the CSP. A wrong page can mislead, never run code.
- **All at once** risks a bad day. The week at `/next` on the real labd, the health check and a one-step rollback keep it small.
