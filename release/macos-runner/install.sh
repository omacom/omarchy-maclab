#!/bin/bash
# Install lab-macos-runner on a lab Mac, in macOS: sudo ./install.sh
#
# Checks the runner and both LaunchDaemons against their signatures by the
# release key pinned below (ssh-keygen -Y verify) before anything else, then
# puts the runner in /usr/local/lab/bin and the LaunchDaemons in
# /Library/LaunchDaemons, for boot and opt-in Fleet presence. Enroll it once
# with the line `lab macos enroll <mac>` or "Set up macOS" on My Macs gives,
# and run `sudo lab-macos-runner setup`. ./install.sh --check only checks the
# signatures; ./install.sh --uninstall removes the runner, both LaunchDaemons
# and its enrolment.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# LAB_SYSROOT is for non-root tests alone; sudo drops it on a real Mac,
# and we refuse it as root so sudo -E or a root shell cannot redirect installs.
root="${LAB_SYSROOT:-}"
root="${root%/}"
if [[ -n $root && $EUID -eq 0 ]]; then
  echo "install.sh: LAB_SYSROOT is for non-root tests only" >&2
  exit 1
fi
label=org.omarchy.maclab.macos-runner
pulse=org.omarchy.maclab.fleet-heartbeat
bin_dir="$root/usr/local/lab/bin"
plist="$root/Library/LaunchDaemons/$label.plist"
support_dir="$root/Library/Application Support/Omarchy Mac Lab"
signer="release@omarchy-m-testing.org"
namespace="omarchy-m-test-release"
# The release signing public key, the same one every file of a Lab release is checked against.
allowed_signer='release@omarchy-m-testing.org namespaces="omarchy-m-test-release" ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIKHA9ywzf4hxAd5Ohzw8tRg5i2lxHAxp2mDV0PWi5o0u'

bootout_wait() {
  local label=$1
  # bootout returns before launchd has let go of the service, and launchd's
  # default ExitTimeOut before SIGKILL is 20 s. Bootstrapping a label
  # launchd still holds fails with "Bootstrap failed: 5: Input/output error".
  launchctl bootout "system/$label" 2>/dev/null || true
  local i
  for (( i = 0; i < 125; i++ )); do
    launchctl print "system/$label" >/dev/null 2>&1 || return 0
    sleep 0.2
  done
  ! launchctl print "system/$label" >/dev/null 2>&1
}

if [[ ${1:-} == --uninstall ]]; then
  [[ $(uname -s) == Darwin ]] || { echo "install.sh: for macOS" >&2; exit 1; }
  [[ -n $root || $EUID -eq 0 ]] || { echo "install.sh: run with sudo" >&2; exit 1; }
  config="$support_dir/macos-runner.json"
  # Withdraw switch consent while the runner still has its enrollment.
  # Keep the installation intact if the lab cannot confirm withdrawal.
  if [[ -f $config ]]; then
    # The runner writes both keys on the first Fleet setting, even
    # before a withdrawal is acknowledged. Legacy runners have neither
    # key nor the fleet command. Never print the enrollment contents.
    if grep -Eq '"fleet(_revision)?"[[:space:]]*:' "$config"; then
      "$bin_dir/lab-macos-runner" fleet --config "$config" off || {
        echo "install.sh: could not withdraw Fleet consent. Reconnect to the lab and retry." >&2
        exit 1
      }
    elif [[ $? != 1 ]]; then
      echo "install.sh: could not read the runner enrollment" >&2
      exit 1
    fi
  fi
  if ! bootout_wait "$pulse" || ! bootout_wait "$label"; then
    echo "install.sh: $label is still loaded after bootout; retry or reboot and run install.sh --uninstall again" >&2
    exit 1
  fi
  rm -f "$plist" "$(dirname "$plist")/$pulse.plist" "$bin_dir/lab-macos-runner"
  rm -rf "$support_dir"
  echo "lab-macos-runner removed"
  exit 0
fi

command -v ssh-keygen >/dev/null 2>&1 || { echo "install.sh: needs ssh-keygen to check the signatures: nothing was installed" >&2; exit 1; }
# Copy the unpacked files into a private temp directory before verifying so
# that the install puts in place the exact bytes that passed verification.
work="$(mktemp -d)"
staged=""
trap 'rm -rf "$work"; [[ -z $staged ]] || rm -f "$staged"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
signers="$work/allowed_signers"
printf '%s\n' "$allowed_signer" > "$signers"
mkdir -p "$work/bin"
for f in bin/lab-macos-runner "$label.plist" "$pulse.plist"; do
  if [[ ! -f $here/$f || -L $here/$f || ! -f $here/$f.sig || -L $here/$f.sig ]] ||
    ! cp -- "$here/$f" "$work/$f" 2>/dev/null ||
    ! cp -- "$here/$f.sig" "$work/$f.sig" 2>/dev/null ||
    ! ssh-keygen -Y verify -f "$signers" -I "$signer" -n "$namespace" -s "$work/$f.sig" < "$work/$f" >/dev/null 2>&1; then
    echo "install.sh: $f is not signed by the release key of Omarchy Mac Lab: nothing was installed" >&2
    exit 1
  fi
done
if [[ ${1:-} == --check ]]; then
  echo "the runner and both LaunchDaemons are signed by the release key"
  exit 0
fi

[[ $(uname -s) == Darwin ]] || { echo "install.sh: for macOS" >&2; exit 1; }
[[ -n $root || $EUID -eq 0 ]] || { echo "install.sh: run with sudo" >&2; exit 1; }
if ! bootout_wait "$pulse" || ! bootout_wait "$label"; then
  echo "install.sh: $label is still loaded after bootout: nothing was installed; retry or reboot and run install.sh again" >&2
  exit 1
fi
install -d -m 0755 -o root -g wheel "$bin_dir"
[[ -d $(dirname "$plist") ]] || install -d -m 0755 -o root -g wheel "$(dirname "$plist")"
# A browser download marks the tarball, and so every file in it, with
# com.apple.quarantine, and install(1) carries it over. launchd refuses a
# quarantined LaunchDaemon ("Bootstrap failed: 5: Input/output error") and
# Gatekeeper kills the unnotarized runner when launchd starts it. All files
# passed the release key's check above, which is the trust this install rests
# on, so each is put in place without it: staged beside its path, cleared, renamed.
put() { # mode source destination
  local attrs
  staged="$(mktemp "$3.new.XXXXXX")"
  install -m "$1" -o root -g wheel "$2" "$staged"
  attrs="$(xattr "$staged")"
  if [[ $'\n'"$attrs"$'\n' == *$'\n'com.apple.quarantine$'\n'* ]]; then
    xattr -d com.apple.quarantine "$staged"
  fi
  mv -f "$staged" "$3"
  staged=""
}
put 0755 "$work/bin/lab-macos-runner" "$bin_dir/lab-macos-runner"
put 0644 "$work/$label.plist" "$plist"
heartbeat="$(dirname "$plist")/$pulse.plist"
put 0644 "$work/$pulse.plist" "$heartbeat"
launchctl enable "system/$pulse" 2>/dev/null || true
launchctl bootstrap system "$heartbeat"
launchctl print "system/$pulse" >/dev/null 2>&1 || { echo "install.sh: $pulse is not loaded after bootstrap" >&2; exit 1; }
launchctl enable "system/$label" 2>/dev/null || true
launchctl bootstrap system "$plist"
launchctl print "system/$label" >/dev/null 2>&1 || { echo "install.sh: $label is not loaded after bootstrap" >&2; exit 1; }
echo "lab-macos-runner installed. Now run the line the lab gave (lab macos enroll <mac>, or Set up macOS on My Macs), then: sudo lab-macos-runner setup"
