---
status: accepted
---

# The lab's web is a Next.js app beside labd

The lab's pages are Go templates with a little vanilla JS (`internal/web/`), ported screen by screen from the Rails site. They work, but they are hard to move forward, and the owner wants a modern interface: live everywhere, charts for performance, a command palette, one design system. The spec (section 2) forbids a Node build chain, and section 5 asks that signed-out pages run no script and be cached at the edge.

We decided:

- **The web is a Next.js app (App Router, React 19, TypeScript, Tailwind v4, shadcn/ui) in `web/`.** It renders every page of the Lab address and of the Docs address, `docs.omarchy-mac.org`. It runs on the mini under launchd, on a Node pinned and shipped inside the Lab release.
- **labd becomes headless.** It keeps everything else: devices, Leases, the job queue, the recovery ladder, Out-of-band control, notifications, stores, sign-in, roles, CSRF, Lab tokens, SSE, Mac and Builder endpoints, exports. `internal/web/` and the page handlers go. Next.js holds no rule of who may see or do what: it forwards the person's cookie and labd decides.
- **One tunnel, two origins behind it.** `cloudflared` routes by hostname and path: `/api/*`, `/auth/*`, `/sign-in`, `/sign-in/*`, `/sign-out`, `/join`, `/install`, `/install/*`, `/healthz` and `/reports/*` (the old-site links) go to labd's socket, and every other path of both addresses to the web's socket. Macs, the Builder, `lab` and MCP never pass through Node. The Docs address is the only address added; ADR 0005's one tunnel and one sign-in stand.
- **The API has a contract.** `api/openapi.yaml` describes every route the web calls; the TypeScript types are generated from it, and a Go test fails when a handler and the file disagree.
- **Pages may run script and are not cached at the edge.** The spec's "no script on signed-out pages" rule and the 60 s page cache go; fingerprinted assets stay cached for a year. No search engine needs the lab.
- **Docs are HTML in this repository with their own fast lane.** Pages live under `docs/site/` as HTML article bodies. A pull request that touches only `docs/site/` runs only the docs checks. On merge, GitHub's signed webhook makes labd fetch that commit's `docs/site/` from GitHub and swap it in, with no Lab release. The web sanitises every page on render.
- **Dark only.** The design is `docs/design/DESIGN.md`.

## Considered options

- **A React app built to static files and embedded in labd.** Keeps the mini Node-free, but every page becomes client-rendered, sign-in and form posts need more glue, and the owner preferred a full framework.
- **Astro with React islands.** Suits content sites; the console is an app with about 60 actions and live streams, so nearly every page would be one large island.
- **A CMS for docs (Payload with Fumadocs, Outline, Wiki.js).** Payload matched the look and gave in-browser drafts, but adds a database and an admin surface on a public host. The owner chose plain HTML in git.
- **Docs through the Lab release.** About 35 minutes from merge to live (CI, release, the 5-minute Deploy poll). Too slow for a knowledge base.
- **Rewriting labd in TypeScript.** The controller is what keeps Macs safe and is modelled in TLA+; the pain was the interface, not the controller.

## Consequences

- AGENTS.md's "No Docker, Kubernetes or Node build chain" and the spec (sections 2, 5, 6 and 11) change to allow Node in `web/` and the pinned Node on the mini, before any Node code lands. `scripts/mini/` still needs only what macOS has: Node comes in the Lab release, not from Homebrew.
- The parity test against Rails (`page_parity_test.go`), `scripts/parity-gate` and `site/` go with the Rails retirement that comes first.
- The web is a second process to watch: the dead-man switch, `scripts/mini/check` and the post-Deploy smoke test cover it. When it is down, labd's API, Macs and `lab` keep working.
- labd names each listener instead of treating every Unix connection as the tunnel. The web reaches labd on its own socket, where labd takes only the web's one forwarded-address header. The web runs as its own user and cannot read the lab's data or secrets.
- The roles and the terms text leave `internal/web` before it goes; the terms keep their bytes and digest, which Volunteers' jobs and Leases depend on.
- Docs content reaches the mini without a signed Lab release. The webhook's HMAC, a check that the commit is on `main`, and the sanitiser bound what a bad page can do: it can say something wrong, never run code.
