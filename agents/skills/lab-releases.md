# Lab Releases

Procedures for building and verifying Omarchy Mac Lab release bundles under `release/`.

## Official vs local builds

- Official Lab releases are produced by `.github/workflows/release.yml` when the owner pushes a release tag.
- Local throwaway verification builds use `release/local.sh vX.Y.Z-rc.N`, which builds under `dist/release/` and signs with a disposable key. `local.sh` builds every component the host can produce and reports why any cross-platform artifact was skipped.
- Verify every file of a built release with `release/check.sh`.

## Benchmark binaries (`release/bench.sh`)

- Built from pinned revisions in `release/bench-pins` plus `tools/bench-macos/` on the release workflow's macOS and arm64 Linux runners.

## Web bundle (`release/web.sh`)

- The Next.js web app rides inside the mini's Lab release bundle — never installed via Homebrew and never built on the mini.
- `release/web.sh` builds `web/` on arm64 macOS using the Node and Corepack versions pinned (with SHA-256 verification) in `release/node-pin`.
- Both the release workflow and `scripts/ci-local release-web` start the unpacked production bundle on a macOS host to verify startup before shipping.
