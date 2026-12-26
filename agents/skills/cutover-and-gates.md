# Cutover & Gate Tests

Operational rules for the gate suites under `scripts/cutover/`. Front door, Alias/dark recordings, Out-of-band, and Hardening suites support three modes: no flags (dry run: prints steps, sends nothing), `--local` (runs against a local `labd` on loopback with stand-in probes), and `--lab` (runs against the live Lab address and writes dated output under `docs/acceptance/`). `scripts/cutover/builder-gate` runs in dry-run or live mode and rejects `--local` (`internal/cutovertest` exercises it offline).

## Front door (`scripts/cutover/front-door/`)

- Holds the thirteen Front door gate tests. `run` executes all thirteen in order and prints each result.
- Tests 1, 2, and 6–13 inspect the wire with `tools/front-door-probe`; under `--local` it also stands in for the edge and tunnel in front of `labd`'s socket, and `FRONT_DOOR_FAULT` injects misbehavior to confirm tests fail.
- Never hold a token and never print an error page in a test. `scripts/mini/edge-facts` queries the mini for counts only, never addresses.
- `settle` is the sole place measurements become settings in `deploy/`.
- `internal/cutovertest` runs these suites against loopback `labd`; no Go test reaches the live Lab address.

## Alias rehearsal & dark recordings (`scripts/cutover/alias-rehearsal`, `dark-recordings`)

- Run in the same three modes and write `docs/acceptance/DATE-alias-rehearsal.md` and `DATE-dark-recordings.md`.
- The rehearsal creates and deletes throwaway custom hostnames and DNS records via `scripts/cloud/alias.sh` and `rehearsal-record.sh`.
- Dark recordings are observations, not gates; print cookies by name only. `scripts/cutover/alias-ask.md` is a draft template for the owner.

## Out-of-band wiring (`scripts/cutover/out-of-band/`)

- Holds the eight Out-of-band gate tests (`dry run`, `--local`, `--lab --mini USER@HOST`).
- `--local` uses `bin/fake-mini` (`tools/fake-mini`) and `bin/hardening-probe` against loopback `labd`.
- **Hard rule**: `--lab` resets real Macs and stops for manual intervention — never start it from an agent session.

## Builder gate (`scripts/cutover/builder-gate`)

- Runs from the owner's Mac, asks `labd` for three builds, and watches the mini via `scripts/mini/build-watch` over SSH.
- Build core limits live in `deploy/builder-cpus`, updated only via `settle cores`.
- `internal/cutovertest` exercises it with mocked builds and timings; no test starts `container`.

## Hardening (`scripts/cutover/hardening/`)

- Holds the fourteen Hardening gate tests (Ready item 8) in the same three modes.
- `--local` uses `bin/fake-github`, `bin/lab-agent`, and `bin/hardening-probe`, authenticating with probe-minted Web passes and simulating a Volunteer's Mac via `lab-agent sim`.
- Test 10 also requires `web/` dependencies installed (builds the web and verifies sign-in against `fake-github`).
- Test 14 runs once in step 14a (`run --lab` consumes that recorded result).
- Test 6 queries the mini via `scripts/mini/secrets-seen`, which prints counts and filenames only, never secret contents.

## Cutover records & `scripts/cutover/ready`

- The cutover closed on 2026-11-21; `day`, `back`, and `confirmed` scripts are retired, while `internal/carrytest` retains carry, rehearsal, and opening checks offline.
- Run `bash scripts/cutover/ready` after editing `docs/acceptance/` to confirm all nine Ready items remain green. Keep `docs/acceptance/cache-policy.md`, every log named by `*.results`, the newest record per Ready item, and the closing cutover/switch records.
