# Contributing

Omarchy Mac Lab tests Omarchy on real Apple Silicon Macs and publishes hardware reports, qualification verdicts, and performance comparisons. [AGENTS.md](AGENTS.md) holds the repository invariants, verification commands, and writing rules for both humans and coding agents.

## Where changes belong

- **Lab services, `lab` CLI, `lab test` suite (`cli/`), web UI, schemas, feature catalogue, and mini/cloud deployment scripts**: here, against `main`.
- **Apple Silicon Omarchy packages (`omarchy-mac`, `omarchy-mac-boot`) or the wider Mac repository map**: [omacom/omarchy-mac-pkgs](https://github.com/omacom/omarchy-mac-pkgs/blob/main/CONTRIBUTING.md).
- **USB-C VDM binary (`macvdmtool`)**: [omacom/macvdmtool](https://github.com/omacom/macvdmtool).

## Before you change code

1. Read [`docs/architecture.md`](docs/architecture.md) for component and trust boundaries.
2. Read [`GLOSSARY.md`](GLOSSARY.md) and use its exact domain terms (do not introduce avoided synonyms).
3. Check [`docs/adr/`](docs/adr/) and [`docs/spec/spec.md`](docs/spec/spec.md) for decisions governing the subsystem you are touching.

## Testing & pull requests

- Run `scripts/ci-local` locally before opening a PR (pass individual step names like `scripts/ci-local go scripts web` while iterating).
- Keep PRs scoped to one coherent change and update docs when Maintainer- or contributor-visible behavior changes.
- Respect all privacy rules in [AGENTS.md](AGENTS.md): never include real serial numbers, MAC addresses, hostnames, usernames, Wi-Fi SSIDs, IP addresses, tokens, or private lab output in PRs, issues, fixtures, or commits.
- Include no AI attribution in commits, PR descriptions, code, or docs.

## Issues

Track work in [GitHub Issues](https://github.com/omacom/omarchy-maclab/issues) following [`docs/agents/issue-tracker.md`](docs/agents/issue-tracker.md) and [`docs/agents/triage-labels.md`](docs/agents/triage-labels.md).

## License

See [LICENSE](LICENSE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
