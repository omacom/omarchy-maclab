# Reviewing Models after a package change

This optional Linux user service watches the public Edge, Stable and RC aarch64 package databases every 15 minutes. It runs independently of labd. It has no Lab token, deployment path, publication rights or reason to contact a test Mac. Only reviewed combinations in [startup.go](../../internal/modelkernel/startup.go) can affect Models.

## Evidence

1. The offline Go reader uses the same bounded archive reader, SHA-256 checks and device tree parser as labd. It records packaged settings and separately computes a projection only for an exact known Aura and U-Boot pair. Missing or changed loader hashes prevent projection. The server continues to require an exact reviewed kernel as well.
2. The compiled evidence covers base trees and separately named firmware and tether variants. Each property records node paths, effective status including disabled ancestors, and argument bytes or a SHA-256 digest for large values. The reader resolves SEP mailbox and DART references to paths so handle renumbering alone does not trigger a change. The property list in [review.go](../../internal/modelkernel/review.go) includes sleep testing and defaults, port power, display arguments, charger and SD workarounds and restore settings. The reader never projects base startup rules onto variants. The public Models index keeps one entry per base tree.
3. The watcher matches the archive's build recipe hash to a published PKGBUILD and reads its immutable kernel source pin. It compares the display gate, selected drivers, device tree changes, raw states and possible startup paths. A sleep controller or test flag cannot establish sleep depth, a successful wake or which firmware a machine actually booted.
4. A candidate contains six package fields for manual review. A changed compiled property, boot package version, tracked driver diff, unknown loader, changed startup path or failed control or replay blocks a new candidate. An existing exact profile records the local reader's configuration only. Inspect the full diff before adding a profile through a normal code change.
5. The independent review worker sends the configured reviewers public release facts, resolved evidence for changed trees and bounded source excerpts. The advisor can rank supplied changes or source paths and select changed facts to replay. The reader renders every value. Unlisted IDs, free text, duplicate selections and supplied expected values fail validation. Excerpts are partial and may omit inherited declarations. No response is executed.
6. Each selected check also tracks the exact board or variant's complete set of captured prerequisites, including previously unchanged fields. Matching loader pairs replay these observations on strictly later kernel versions, ordered by the numeric kernel, Aurora release and package revision. The earliest recorded property set for each board binds absent properties too. New, removed, moved or modified properties prompt investigation. A later selection cannot overwrite an earlier expected value. The full deterministic comparison runs independently of selections and credentials.
7. Each reviewer has a separate budget of four attempts per rolling 24 hours across channels and two attempts per build and predecessor, with at least one hour between attempts for the same pair. Completed jobs are reused across channels only when both identities match.

## Review policy

The poller saves package changes before looking up source. Missing source evidence stops the review and leaves the last verified channel pointer in place. The poller records each observed predecessor separately and retries archived comparisons even if the channel moves again. A verified comparison and decision are saved before any CLI runs. The first reviewed baseline needs no model call. Each subsequent distinct pair gets a primary review, even when no tracked facts changed.

A second reviewer independently examines the same evidence when a startup control or saved assertion fails, the display gate or boot package changes, loaders change or are unknown, the primary is unavailable, or important changes lack selected checks. Those include controller changes, distinct startup projections, firmware variants and changed or removed compiled prerequisites. The summary lists remaining gaps. Neither reviewer can approve a startup profile, change a decision or publish a Models update. The worker runs separately so a long review does not delay the next poll.

## Large releases

The local comparison keeps the complete source file list. The advisory request sends the file count, citable excerpts, all changed facts, and replay mismatches. The evidence budget is 90,000 characters of serialized JSON. If necessary, the watcher first removes duplicate current values already supplied in the change pairs, then trims lower-priority excerpts, then drops unchanged board context. The request records the original excerpt count and any reduced property scope. Only excerpts actually sent can be selected. If changed evidence alone exceeds the budget, the watcher keeps the full deterministic report and stops before invoking either reviewer or consuming an attempt.

## Installation

Use a Linux user account with Python 3, Go, Git, systemd and sibling checkouts of omarchy-pkgs and linux-aurora under the workspace. The example unit assumes the workspace is in `~/dev/omarchy`. Adjust its `--workspace` argument if necessary. The worker needs authenticated `codex` and `agy` commands on the user manager's PATH. Set PRIMARY_MODEL and DEEP_MODEL to their respective CLI identifiers. Both use high effort. The worker checks the primary's actual high-effort command options and login status and checks the secondary's required flags before reserving an attempt. Incompatible installations show `setup required` and retry on the next poll without consuming the request budget. The tested CLI versions are `codex` 0.180.0 and `agy` 1.6.7.

The example service uses the default file login in `~/.codex`. The primary CLI needs write access to that directory to lock and atomically refresh its login. The service keeps its settings read-only and masks saved sessions and history. The CLI runs in ephemeral mode with user configuration ignored. To use a dedicated login, set CODEX_HOME and the matching directory permissions in the service and authenticate that account separately. The secondary CLI needs writable local account and cache directories.

Build and install from the repository root. Reinstall the reader and scripts after reviewing changes to the logic.

```sh
umask 077
config=$HOME/.config/omarchy-model-review
install -d -m 700 "$config" ~/.local/state/omarchy-model-review ~/.local/lib/omarchy-model-review
printf '%s\n' "${PRIMARY_MODEL:?}" > "$config/primary-model"
printf '%s\n' "${DEEP_MODEL:?}" > "$config/deep-model"
go build -o ~/.local/lib/omarchy-model-review/inspect ./tools/model-review
install -m 600 tools/model-review/{watch,advisor,reviewer}.py ~/.local/lib/omarchy-model-review/
mkdir -p ~/.config/systemd/user
install -m 600 tools/model-review/omarchy-model-{review.timer,review.service,advice.service} ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now omarchy-model-review.timer
systemctl --user start omarchy-model-review.service
```

The timer uses the queued worker exclusively. It never falls back to OpenRouter. A standalone invocation of watch.py without either `--queue-reviews` or a primary-model file retains the legacy model and owner-only openrouter.key configuration.

Read `edge.txt`, `stable.txt` or `rc.txt` under `~/.local/state/omarchy-model-review/` for decisions, reviewer status and selected checks. The matching JSON pointer identifies the snapshot and predecessor. On a local recipe miss the watcher fetches master from the public package repository into a private Git store and searches its complete recipe history. The two private object stores borrow objects from omarchy-pkgs and linux-aurora. Keep both checkouts available. Neither checkout is updated by the timer. Inspect both units with `journalctl --user -u omarchy-model-review.service -u omarchy-model-advice.service`. Stop polling with `systemctl --user disable --now omarchy-model-review.timer`.

To request a deeper review for an existing comparison, run the following commands. A request respects both attempt limits and reuses any completed review.

```sh
python3 -B ~/.local/lib/omarchy-model-review/reviewer.py --state ~/.local/state/omarchy-model-review \
  --config ~/.config/omarchy-model-review --request-deep edge
systemctl --user start omarchy-model-advice.service
```

## Upgrading older snapshots

Reinspect each historical baseline with its original package database and matching kernel archive before comparing it with a new snapshot. Run the rebuilt inspector with the database and archive paths as arguments, verify the package and loader identities against the old snapshot and replace the snapshot atomically under the state lock. The watcher refreshes current snapshots missing compiled evidence. It refuses to treat unavailable historical properties as absent.

In standalone legacy mode the watcher migrates matching selections using the verified comparison and ignores the old prose. No extra request is needed for that pair. The original response remains in the local archive for audit.

## Offline verification

```sh
go test ./internal/modelkernel ./tools/model-review
python3 -B -m unittest discover -s tools/model-review
```

Tests use synthetic archives and a stand-in transport. They require no API token.
