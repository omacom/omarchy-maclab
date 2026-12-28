# Architecture

Omarchy Mac Lab tests Omarchy on real Apple Silicon Macs and publishes verified and community hardware reports, qualification verdicts, and performance comparisons. This document maps the components and boundaries; [`GLOSSARY.md`](../GLOSSARY.md) defines the domain vocabulary, [`docs/adr/`](adr/) records architectural decisions, and [`docs/spec/spec.md`](spec/spec.md) holds the full specification.

## System overview

```text
Internet / Volunteers / Maintainers
  └── Cloudflare Edge + Tunnel (Front door, scripts/cloud/edge.json)
        ├── web/ (Next.js App Router on mini, pinned Node runtime)
        │     └── Unix socket + Ed25519 Web passes ──► labd (Go controller + SQLite)
        └── labd direct endpoints (uploads, downloads, report deletion, GitHub docs webhook)
              ├── oobd (com.maclab.oobd) ──► macvdmtool reboot/nop (USB-C reset on Lab-owned Macs)
              ├── lab-builder ──► macOS container VMs (builder/Containerfile, builder/pkg/Containerfile)
              └── lab-agent (enrolled Test machines: Lab-owned & Volunteer Macs)
```

## Module map

| Path | Responsibility |
| --- | --- |
| `cmd/labd`, `internal/server`, `internal/sqlitedb` | Central lab controller, HTTP/Unix-socket API, SQLite state stores, GitHub auth/webhook handling, report deletion, and job orchestration. |
| `cmd/oobd`, `internal/oob`, `internal/oobd` | Out-of-band power/reset daemon on the mini; serializes `macvdmtool` `reboot` and `nop` calls (explicitly rejecting `dfu`) against Lab-owned Macs cabled to the mini's USB-C ports. |
| `cmd/lab-builder`, `builder/` | Builds test kernels and packages inside isolated macOS container VMs (`deploy/builder-cpus` governs core allocation). |
| `cmd/lab-agent`, `internal/agent`, `internal/sshsig` | Enrolled Mac daemon executing queued Qualification, Performance, and Lease jobs under signed control. |
| `cmd/lab`, `internal/client` | Maintainer and Omarchy M team CLI (`lab status`, `lab run`, `lab reset`, `lab exec`, `lab lease`, `lab test`). |
| `cmd/lab-esp`, `cmd/lab-loop`, `cmd/lab-macos-runner`, `cmd/lab-recovery-default`, `cmd/lab-workflow` | Specialized helpers for ESP rotation, autonomous test loops, macOS benchmark runs and opt-in Fleet heartbeat and restart requests, recovery boot defaults, and workflow execution. |
| `cli/`, `cmd/lab/test.go`, `internal/labtest` | Standalone `lab test` hardware check suite (transitioning from its legacy `omarchy-m-test` name) run on an Apple Silicon Mac under Omarchy without Lab login; restores any temporary state and never reboots or touches encryption/boot files. |
| `web/` | Next.js web application (ADR 0007); sole Node workspace in the repo. Shipped pre-built inside Lab releases with a pinned Node binary. |
| `schema/`, `catalogue/` | JSON report schemas (`schema/`) and Apple Silicon board/feature catalogue (`catalogue/`). |
| `deploy/`, `scripts/mini/`, `scripts/cloud/`, `scripts/cutover/` | LaunchDaemons, macOS mini host setup/maintenance scripts, Cloudflare/Porkbun edge tooling, and gate test suites. |
| `release/` | Lab release packaging (`release/local.sh`, `release/web.sh`, `release/bench.sh`, `release/check.sh`) built by `.github/workflows/release.yml`. |
| `internal/repotest`, `internal/minitest`, `internal/cloudtest`, `internal/cutovertest`, `internal/carrytest` | Offline verification suites covering repo layout, kept `maclab` names, fake mini host, fake Cloudflare API, loopback Front door/Hardening/Out-of-band gates, and cutover replay. |

## Trust & safety boundaries

- **Privacy scrubbing**: `internal/reports`, `internal/labtest`, and `cli/` enforce that no published or uploaded report includes serial numbers, MAC addresses, hostnames, usernames, Wi-Fi SSIDs, IP addresses, disk IDs, key slots, or home-directory contents (while lab Macs carry a public GitHub-style Mac handle per ADR 0006, except a Mac whose account was Blocked or Forgotten shows "no handle" until another handle is assigned).
- **Access levels & Leases**: a Volunteer chooses `Qualification` (kernels and `lab test`; never a root shell or arbitrary scripts) or `Full`. Currently Installed runs and Promotion are restricted to Lab-owned Macs (`docs/spec/spec.md`, `internal/server/installed.go`); Volunteer Macs are never Promoted. Leases serialize exclusive access per Mac; under ADR 0008, actions that run on, change, or watch a Mac live require the person's own Lease (including Maintainers), while `Admin` may act on a free Mac without a Lease (except Installed runs, freeze-entry, recovery mode and Fleet restarts) and Maintainers/Volunteers retain narrow Lease-free actions listed in ADR 0008 — notably a `Maintainer` may trigger a `Hard reset` (not a `Proving reset`) of an unleased Mac in `Needs hands` (`internal/server/may.go`). Fleet restarts require a Maintainer’s own current Lease and local consent on a dedicated Lab-owned Mac. Every `lab exec` writes an `Exec record` separately from a Volunteer Mac's local audit log.
- **Front door & docs isolation**: all public traffic enters through one Cloudflare tunnel (ADR 0002, ADR 0005). `web/` authenticates to `labd` over a local Unix socket with Ed25519-signed Web passes (`internal/webpass`). Merging to `main` updates `docs/site/` on the mini via a signed GitHub webhook checked forward-only with regular-file and size bounds.
- **Mini host hardening**: `deploy/` LaunchDaemons invoke Homebrew binaries only from root-owned copies under `/usr/local/lab/tools/current/<formula>/`, never `/opt/homebrew`.
- **Kept identifiers**: enrolled Macs and persisted records keep `maclab`-prefixed paths, env vars, systemd units, schema IDs, and `com.maclab.oobd` even though the product is Omarchy Mac Lab (`internal/repotest/keptnames_test.go`).

## Cross-repository boundaries

- **Package & installer inputs**: tests Releases and Candidate sets produced by [omacom/omarchy-pkgs](https://github.com/omacom/omarchy-pkgs) and [omacom/omarchy-mac-installer](https://github.com/omacom/omarchy-mac-installer).
- **Out-of-band binary**: `oobd` invokes `macvdmtool` from [omacom/macvdmtool](https://github.com/omacom/macvdmtool).
- **Mac stack ownership map**: see [omacom/omarchy-mac-pkgs CONTRIBUTING.md](https://github.com/omacom/omarchy-mac-pkgs/blob/main/CONTRIBUTING.md).
