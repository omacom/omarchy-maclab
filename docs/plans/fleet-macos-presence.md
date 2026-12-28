# Showing macOS in Fleet

**Proposal for review.** A Mac can be online in macOS while unavailable for Omarchy work. Keep its location, owner, current Lease and history in the same enrollment. Answer “which OS just checked in?” separately from “can I run a job?”.

## What Fleet can tell today

- [Fleet](../../internal/server/page_macs.go) keeps offline enrollments in the unfiltered list. A missing pin means the enrollment has no shared location. The Omarchy agent’s last heartbeat drives [liveness](../../internal/server/device.go).
- At boot the [macOS runner](../../cmd/lab-macos-runner/main.go) may report whether the desktop opened unattended. It then [polls for a run](../../internal/macosrunner/runner.go) and exits when there is none. The [server](../../internal/server/macos.go) records attendance and OS build reports separately. Neither timestamp is a continuous presence signal. A queued benchmark, a cable sighting and a silent Omarchy agent cannot identify the active OS.

## Proposed behavior

1. Offer a separate, explicit macOS presence opt-in at enrollment or setup. An already enrolled Mac stays unchanged until enabled at the Mac. Use a lightweight periodic task independent of the benchmark runner. Never call the benchmark poll, launch a job, change login settings or wake the Mac for presence.
2. Send an authenticated empty check-in once per minute while awake. Use the existing runner identity scoped to the current enrollment. Record only the server receive time in memory. No username, desktop activity, location or identifiers in the body. Drop the observation on opt-out, revocation, retirement or re-enrollment. A labd restart waits for a fresh observation.
3. Show **macOS · unavailable for Omarchy jobs** in the team table, map details and owner’s Mac page only for a check-in less than three minutes old. A fresh Omarchy heartbeat wins and clears the prior macOS signal immediately. Expiry returns to the ordinary agent state. Retain any Needs hands warning, active job or Lease. Keep macOS out of the Available count and show a distinct OS indicator on both maps.
4. Never write a macOS check-in to the Omarchy agent’s last-seen time. Keep the scheduler, remote commands, recovery, watchdogs and existing Lease permissions independent of this signal. Do not project a live observation into historical playback.

## Verification before enabling

Use a fake clock for expiry, concurrent reports and rapid OS switches. Exercise a disconnected Mac, revocation, a reused name, the no-run boot path, a scheduled benchmark and an unchanged older runner. Check team, owner and signed-out visibility. On one consenting, idle test Mac, observe Omarchy → macOS → sleep → wake → Omarchy in both views, with no benchmark or recovery action triggered.
