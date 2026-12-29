# omarchy-maclab

Omarchy Mac Lab tests Omarchy on real Apple Silicon Macs and publishes what it finds. One repository holds the lab's Go programs (`cmd/`, `internal/`), the `lab test` suite (`cli/`, transitioning from its legacy `omarchy-m-test` name), the report schema (`schema/`), the feature catalogue (`catalogue/`), the installer (`installer/`), the Next.js web (`web/`), deployment scripts (`deploy/`, `scripts/`), and release packaging (`release/`). For the wider Apple Silicon Mac repository map, see [omacom/omarchy-mac-pkgs CONTRIBUTING.md](https://github.com/omacom/omarchy-mac-pkgs/blob/main/CONTRIBUTING.md).

## Start here (disclosed references)

Read the matching guide before editing that area:

- [`docs/architecture.md`](docs/architecture.md) — system layout, processes, trust boundaries, and data flows.
- [`GLOSSARY.md`](GLOSSARY.md) — canonical vocabulary and avoided synonyms; read before naming anything.
- [`docs/adr/`](docs/adr/) — Architecture Decision Records; surface contradictions rather than overriding silently.
- [`docs/spec/spec.md`](docs/spec/spec.md) — locked architecture and operations contract.
- [`agents/skills/cutover-and-gates.md`](agents/skills/cutover-and-gates.md) — Front door, Alias, Out-of-band, Builder, and Hardening gate tests and dry-run/local/lab rules.
- [`agents/skills/lab-releases.md`](agents/skills/lab-releases.md) — building, verifying, and shipping Lab releases (`release/`).
- [`docs/agents/issue-tracker.md`](docs/agents/issue-tracker.md), [`docs/agents/triage-labels.md`](docs/agents/triage-labels.md), [`docs/agents/domain.md`](docs/agents/domain.md) — GitHub issue workflow, triage labels, and domain doc usage.

## Safety, privacy & architecture invariants

- **Privacy is a hard requirement**: reports never carry serial numbers, MAC addresses, hostnames, usernames, Wi-Fi network names, IP addresses, disk identifiers, key slots, or home-directory content. (Deliberately public GitHub Mac handles per ADR 0006 are not private identifiers.)
- **Read-only test suite**: `lab test` (and its legacy `omarchy-m-test` entrypoint in `cli/`) never reboots a machine and never touches disk encryption or boot files; every change it makes is restored.
- **Live fleet source of truth**: which Macs are in the lab, and whose, comes from the live lab (`lab status`), never from notes in the repo. The team no longer uses Chris's lab: tell the owner of any team Mac still enrolled there.
- **No live hardware or cloud calls in tests**: never run `scripts/cutover/out-of-band/ --lab` from an agent session (it resets real Macs and waits for hands). `scripts/cloud/` defaults to dry-run (`--check` reads only, `--apply` writes); Cloudflare tokens come only from `--token-file` or a hidden prompt, never an argument, environment variable, or Keychain, and are never printed. `scripts/cloud/edge.json` is the edge settings source of truth, and the zone script must fail when any setting drifts. `internal/cloudtest` runs against a local stand-in: no automated test calls Cloudflare.
- **Vocabulary & kept names**: the product is **Omarchy Mac Lab**; `omarchy-maclab` is only this repository, and "maclab" alone means Chris Kearney's project. Use `GLOSSARY.md` terms and invent none. Enrolled Macs and stored records keep their `maclab` identifiers (`MACLAB_*`, `/var/lib/maclab`, `/etc/maclab`, `~/.config/maclab`, `~/.local/share/maclab`, systemd units, `com.maclab.oobd`, kernel command-line keys, schema IDs, ESP names); `internal/repotest` fails if any change.
- **No Docker or Kubernetes**: `builder/Containerfile` and `builder/pkg/Containerfile` are the Builder's VM images and stay.
- **Node is for `web/` alone (ADR 0007)**: its build chain lives in `web/` with the root `pnpm-workspace.yaml` and frozen `pnpm-lock.yaml`; nothing else builds or runs with Node. The web ships to the mini only inside a Lab release beside its pinned, SHA-256-verified Node runtime — never via Homebrew and never built on the mini. No script in `scripts/mini/` may require Node. Report deletion stays in `labd` so deletion links keep working if `web` stops.
- **Mini host boundary (`scripts/mini/`)**: scripts run on macOS with only built-in tools (no `python3`, `git`, or `cc`; `brew` only during setup and Maintenance runs, never as root; `otool` from Command Line Tools is allowed in setup and `scripts/mini/check`). No LaunchDaemon in `deploy/` may reference `/opt/homebrew` — Homebrew tools run from their root-owned copy at `/usr/local/lab/tools/current/<formula>/`. `scripts/mini/guest/` is the sole exception (runs on the Debian backup guest).

## Verification

Run `scripts/ci-local` before opening a pull request; it mirrors `.github/workflows/tests.yml`. For targeted checks while iterating, pass step names (for example `scripts/ci-local go scripts web`). Run `bash scripts/cutover/ready` after touching `docs/acceptance/`.

## Style & Git

- Write Markdown in full unwrapped lines; break only at structural boundaries.
- Keep commits atomic and describe what changed. Include no AI attribution anywhere (no Co-Authored-By trailers, no "Generated with", no model names in commits, PRs, issues, code, or docs).
