# macOS in Fleet

The 2D and 3D maps show a teal heartbeat on a Mac running macOS, on both the host and Lease holder's rings. Select the Mac for the last check-in in UTC. The table and Health filter count macOS separately. Active jobs and Needs hands take priority. A heartbeat never makes an Omarchy job eligible.

## At the Mac

Install and enroll the signed macOS runner for this enrollment using the Lab's macOS setup instructions. Installing or upgrading alone leaves reporting off for existing enrollments. The heartbeat has its own signed LaunchDaemon. It runs once per minute while awake and never calls the benchmark poll. These settings do not change FileVault, automatic login or the startup disk.

For presence only, run `sudo /usr/local/lab/bin/lab-macos-runner fleet presence` in macOS.

For a dedicated Lab-owned Mac only, first verify that Omarchy is the persistent startup disk and that this Mac can boot macOS once and return to Omarchy on a normal restart. Save work and arrange for someone to be present if FileVault needs a password. Run `sudo /usr/local/lab/bin/lab-macos-runner fleet switch --omarchy-default` in macOS to authorize both presence and Fleet restarts. The flag is a local confirmation of the default. Return to presence only if the startup disk will change.

Run `sudo /usr/local/lab/bin/lab-macos-runner fleet off` to stop reporting and withdraw consent. If labd cannot be reached, the setting applies locally. Reconnect and repeat the command to confirm withdrawal with labd before leaving macOS. Rotating or revoking the runner also ends its consent.

## From Fleet

A Maintainer, including Admin, must hold their own current Lease. Use either map, select the Mac, choose **Restart into macOS** or **Restart into Omarchy**, then confirm. Save work on the other OS first. A Volunteer Mac can report presence only. A Mac running a job or undergoing maintenance cannot switch. Restarting shows in amber until the destination checks in. If the switch is unconfirmed, inspect the Mac before requesting another restart.

- From Omarchy, an updated lab-agent acknowledges the request, checks the persistent default and refuses to replace a different next boot. It selects macOS for one boot. The agent requests final authorization after setting the one-shot. A refusal clears the one-time selection. The existing macOS benchmark flow stays separate.
- From macOS, the enrolled runner receives a single restart instruction for its current boot. It rechecks local consent and performs a normal restart to the confirmed default. A machine configured to start macOS by default cannot use this route to select Omarchy.
- A confirmation can be used once within two minutes. A submitted request expires after 90 seconds without pickup. An accepted switch waits up to five minutes for the other OS. A lost reply, a sleeping Mac or a labd restart cannot turn into a delayed restart request on a later boot.

## What the Lab keeps

The existing runner identity authenticates the check-in. Only the reporting mode, its revision and a flag preventing automatic idle resets persist alongside the runner's enrollment. labd records receive time in memory. Switch mode also supplies a hash of the boot session scoped to that boot. The browser receives a short-lived confirmation tied to the session and Lease. No desktop activity, username, raw session ID or exact location is sent. The People record names the person requesting a switch, the Mac and the target OS.

During a restart both maps show the destination and wait for its check-in. The first macOS check-in takes effect even while an earlier Omarchy check-in is still fresh. The next Omarchy check-in clears the macOS reading immediately. After three minutes without a macOS heartbeat the live marker expires. A sleeping Mac stays protected from the idle reset watchdog until Omarchy checks in, the runner opts out or its enrollment ends. Live status and restart controls stay out of historical playback.

## Physical acceptance

On an idle, consenting Lab-owned Mac, verify the persistent default locally and take a Lease. Verify presence, opt-out, sleep and wake. Check the same pin, Lease, job and Health status on both projections. Request one switch each way, verify the actual operating system at the Mac after each check-in, and confirm no benchmark started. Release the Lease when finished.
