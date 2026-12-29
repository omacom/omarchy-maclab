# One install on Omarchy for both systems of a Mac

Question (owner, 2026-11-28): can one install, run on Omarchy, put Omarchy Mac Lab on both Omarchy and macOS of the same Mac? Researched 2026-11-28 (Brisbane). This note gathers facts and states a leaning; the decision is the owner's. The leaning is written into the spec (section 22, "Setting up macOS"; section 1 holds the one open point, how the package is signed).

## Answer

Not with Omarchy alone. On an existing, unmanaged Mac the floor is **one command on Omarchy and one signed package opened in macOS**. The Mac then comes back to Omarchy and finishes by itself, with no token copied and no web step.

## Why Omarchy can't install into macOS

- **The Data volume is always encrypted.** On Apple silicon it is encrypted even with FileVault off; its key is then protected by the Secure Enclave's hardware UID rather than also by the user's password. [Apple: Volume encryption with FileVault](https://support.apple.com/guide/security/volume-encryption-with-filevault-sec4c6dc1b6e/1/web/1)
- **Linux has no driver for it.** apfs-fuse is read-only and lacks hardware-encrypted volumes; linux-apfs-rw has no encryption support. [apfs-fuse](https://github.com/sgan81/apfs-fuse#readme), [linux-apfs-rw](https://github.com/linux-apfs/linux-apfs-rw), [Asahi: platform security](https://asahilinux.org/docs/platform/security/)
- **Nothing else runs code we place.** The system volume is sealed. Preboot and NVRAM select what boots but run nothing of ours. The runner's LaunchDaemon has to be in `/Library/LaunchDaemons`, on the Data volume. [Apple: signed system volume](https://support.apple.com/guide/security/signed-system-volume-security-secd698747c9/web), [Apple: boot policy](https://support.apple.com/en-lb/guide/security/sec7d92dc49f/web)
- **The ESP (FAT32) is shared but inert.** Both systems can write it, but macOS runs nothing from it. It works as a mailbox only.
- **Recovery is not a shortcut.** The boot picker can launch installer media from FAT32, but only after the person holds the power button, picks the media and authenticates. That is more work than opening a package, and `asahi-bless` can't select that path. [Asahi: boot picker](https://asahilinux.org/docs/platform/introduction/#boot-picker), [asahi-bless source](https://github.com/AsahiLinux/asahi-nvram/blob/master/asahi-bless/src/lib.rs#L271-L292)
- **macOS device management** (MDM) could push a required package with no one at the Mac, but only to a Mac already enrolled in that management. The lab's Macs aren't. [Apple: installing packages](https://developer.apple.com/documentation/devicemanagement/installing-packages)

## Leaning: pairing through the ESP

1. **On Omarchy.** `lab-agent setup` ends by asking "Set up macOS on this Mac too? [y/N]" (skipped under `lab lend --and-test`, which runs `lab test` first and offers `sudo lab-agent setup-macos` afterwards); an enrolled Mac gets a standalone `sudo lab-agent setup-macos`. lab-agent, signed in with its device secret, asks labd for a **macOS setup** R. R is signed by labd and names one attempt, the enrollment, the Lab address and an expiry. lab-agent writes R to `<esp>/maclab/macos-setup` and runs `boot-macos-once` in pairing mode, printing the package's address.
2. **In macOS.** The person logs in (FileVault unlock and login are theirs) and opens `lab.omarchy-mac.org/macos.pkg`. The package is Developer ID signed and notarized, and Installer asks for their admin password itself. It installs `lab-macos-runner` and its LaunchDaemon after verifying the runner's release signature, then looks for an unexpired R on the internal ESPs: with none it skips ESP pairing (leaving the runner installed for the one-time `lab macos enroll` line); with several it refuses ESP pairing without writing a reply; with one it checks R's signature, generates the runner's key pair K and keeps the private half root-only, writes `{pubK, sign_K(R)}` to `<esp>/maclab/macos-setup-reply`, reads it back to check, and reboots. **It sends nothing to labd.**
3. **Back on Omarchy.** lab-agent reads the reply and sends it to labd over its device-secret channel (retrying while labd is unreachable until labd answers or R expires). labd activates K for that enrollment, shows **Paired (awaiting first macOS check-in)**, and queues the initial macOS check-in run when no macOS build is recorded yet. It shows **Runner verified** only after K's first authenticated macOS check-in. A repeat of the same commit is accepted again (idempotent); a stale attempt is refused without touching a runner already installed, and an old runner stays valid until the new one checks in.

What this proves: whoever wrote the reply could write this Mac's ESP, and only this Mac's Linux agent could hand it in. Someone who only reads R can't activate anything; someone who can write the ESP could substitute a reply. It shows continuity through the ESP, not that both systems share the same silicon, and it collects no hardware identifier.

Fallback where the ESP can't be found or trusted: the person matches a short code on My Macs.

### Rejected in the debate

- **A token on the ESP that the bearer can redeem.** Anyone who reads it can redeem it first. Expiry and deletion don't stop a copy.
- **Pairing where the first claim wins.** A reader of the ESP can reserve the slot or cancel the pairing, and a real retry looks like a second claim.
- **`curl … | sudo sh` in macOS.** A compromised Lab host can swap both the script and the key it carries. A Developer ID package (Gatekeeper checks it, and the package's publisher is checked) has a trust chain of its own. The installer repository already has a Developer ID Installer identity ([identity.conf](https://github.com/omacom/omarchy-mac-installer/blob/e0aa53fdf4fcf8eb5cbd68bbeb3a255a37bc5028/Packaging/identity.conf#L30-L33)).
- **`systemd.run=` or a boot entry written from macOS.** It edits boot files and trips Limine's config checksum.
- **The installer writing a key into Omarchy's root filesystem.** The installer streams `root.img` raw to the partition ([omarchy_image.py](https://github.com/omacom/omarchy-mac-installer/blob/e0aa53fdf4fcf8eb5cbd68bbeb3a255a37bc5028/Engine/overlay/src/omarchy_image.py#L53-L98)). Its only per-install handoff is `omarchy/install.conf` on the ESP ([efi-encryption-handoff.md](https://github.com/omacom/omarchy-mac-installer/blob/main/docs/efi-encryption-handoff.md)).

### For a fresh Mac, later

The Omarchy Mac installer runs in macOS before Omarchy exists. A Lab opt-in there could install the runner and leave R for lab-agent on the ESP, which is a true single execution, but on macOS, not Omarchy. It is outside the retrofit work.

## Gaps remaining in this checkout

- The Lab's ESP finder takes the first FAT match among `/boot/efi`, `/efi` and `/boot` ([limine.go](../../internal/agent/limine.go)). Pairing should check that it is the ESP this boot came from.
- `lab-macos-runner` still ships as a tarball with `release/macos-runner/install.sh` (which now verifies signatures with `ssh-keygen -Y verify` against the pinned release key) rather than a notarized `lab-macos-runner.pkg` with ESP pairing.

*(Earlier gaps noted on 2026-11-28 have since landed: `blessMacOSNext` in [macos.go](../../internal/agent/macos.go) sets `asahi-bless --next --set-boot` before posting `macos-started` and restores the next boot if labd refuses, `release/macos-runner/install.sh` verifies release signatures, and `sudo lab-macos-runner setup` is implemented in [main.go](../../cmd/lab-macos-runner/main.go).)*
