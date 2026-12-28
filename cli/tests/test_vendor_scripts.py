"""Direct tests for the vendored omarchy-mac shell scripts.

Runs the bundled mac-check and apple-audio-check.sh scripts under bash with an
isolated PATH of stubbed system commands and a temporary hardware root, so no
test talks to real systemd, PipeWire or host hardware files under /proc, /sys
or /run. mac-check honors OMARCHY_HARDWARE_ROOT for all file reads;
apple-audio-check.sh still globs host system-preset/*.preset for its unasserted
preset check, so these tests assert only speaker amps unlocked this boot and
speaker DSP sink present, which depend solely on stubbed systemctl, journalctl
and pactl.
"""

from __future__ import annotations

import os
import shutil
import stat
import subprocess
import tempfile
import unittest

from omarchy_m_test import bundled


def _find_bash() -> str | None:
    """Return a bash 4.2+ binary (supporting [[ -v var ]] and mapfile), or None."""
    seen: set[str] = set()
    for candidate in (shutil.which("bash"), "/opt/homebrew/bin/bash", "/usr/bin/bash", "/bin/bash"):
        if not candidate or candidate in seen or not os.path.exists(candidate):
            continue
        seen.add(candidate)
        probe = subprocess.run(
            [candidate, "-c", "[[ -v PATH ]] && mapfile -t a <<<ok && [[ ${a[0]} == ok ]]"],
            capture_output=True,
            text=True,
            check=False,
        )
        if probe.returncode == 0:
            return candidate
    return None


BASH = _find_bash()


class _VendorScriptHarness(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="omarchy-m-test-vendor-")
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.bin_dir = os.path.join(self.tmp, "bin")
        self.root_dir = os.path.join(self.tmp, "root")
        self.runtime_dir = os.path.join(self.tmp, "run")
        self.home_dir = os.path.join(self.tmp, "home")
        for directory in (self.bin_dir, self.root_dir, self.runtime_dir, self.home_dir):
            os.makedirs(directory, exist_ok=True)

    def link_tool(self, name: str, target: str | None = None) -> None:
        source = target or shutil.which(name)
        if not source:
            self.fail(f"required standard tool not found on host PATH: {name}")
        os.symlink(source, os.path.join(self.bin_dir, name))

    def write_stub(self, name: str, body: str) -> None:
        path = os.path.join(self.bin_dir, name)
        with open(path, "w", encoding="utf-8") as f:
            f.write("#!/bin/sh\n" + body)
        os.chmod(path, os.stat(path).st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)

    def write_root_file(self, relpath: str, content: bytes | str) -> None:
        path = os.path.join(self.root_dir, relpath.lstrip("/"))
        os.makedirs(os.path.dirname(path), exist_ok=True)
        mode = "wb" if isinstance(content, bytes) else "w"
        kwargs = {} if isinstance(content, bytes) else {"encoding": "utf-8"}
        with open(path, mode, **kwargs) as f:
            f.write(content)

    def base_env(self, extra: dict[str, str]) -> dict[str, str]:
        return {
            "PATH": self.bin_dir,
            "HOME": self.home_dir,
            "LC_ALL": "C",
            "OMARCHY_HARDWARE_ROOT": self.root_dir,
            "XDG_RUNTIME_DIR": self.runtime_dir,
            **extra,
        }


@unittest.skipUnless(os.name == "posix" and BASH is not None, "needs POSIX with bash 4.2+")
class MacCheckSpeakerProtectionTest(_VendorScriptHarness):
    def setUp(self):
        super().setUp()
        for tool in ("awk", "basename", "cat", "env", "grep", "head", "sed", "sort", "tail", "tr"):
            self.link_tool(tool)

        self.write_root_file("proc/device-tree/compatible", b"apple,j704\0apple,t6041\0apple,arm-platform\0")
        self.write_root_file("proc/device-tree/model", b"Apple MacBook Pro (14-inch, M4, 2024)\0")
        self.write_root_file("proc/stat", "btime 1700000000\n")
        self.write_root_file("proc/asound/cards", " 0 [AppleJ704      ]: AppleJ704 - AppleJ704\n")
        self.write_root_file("usr/lib/modules/6.14.0-asahi/pkgbase", "linux-asahi\n")
        self.write_root_file("usr/lib/modules/6.14.0-asahi/vmlinuz", b"")

        self.write_stub("id", 'printf "1000\\n"\n')
        self.write_stub(
            "uname",
            'case "$1" in\n'
            '  -m) printf "aarch64\\n" ;;\n'
            '  -r) printf "6.14.0-asahi\\n" ;;\n'
            '  *) printf "unexpected uname args: %s\\n" "$*" >&2; exit 99 ;;\n'
            'esac\n',
        )
        self.write_stub("sudo", "exit 1\n")
        self.write_stub("findmnt", "exit 1\n")
        self.write_stub("omarchy-apple-silicon-boot-check", "exit 0\n")
        self.write_stub(
            "pacman",
            'case "$1" in\n'
            '  -Qqo) printf "linux-asahi\\n" ;;\n'
            '  -Q) printf "%s 6.14.0-1\\n" "$2" ;;\n'
            '  -Qq) ;;\n'
            '  -Si) printf "Repository      : alarm\\n" ;;\n'
            '  *) printf "unexpected pacman args: %s\\n" "$*" >&2; exit 99 ;;\n'
            'esac\n',
        )
        self.write_stub("pacman-conf", 'printf "core\\nextra\\nalarm\\n"\n')
        self.write_stub("nmcli", 'printf "wlan0:wifi:connected\\n"\n')
        self.write_stub("NetworkManager", 'printf "wifi.backend=iwd\\n"\n')
        self.write_stub("timeout", 'shift\nexec "$@"\n')
        self.write_stub("bluetoothctl", 'printf "Controller 00:00:00:00:00:00\\n\\tPowered: yes\\n"\n')
        self.write_stub("coredumpctl", "exit 0\n")
        self.write_stub("jq", "exit 0\n")
        self.write_stub(
            "systemctl",
            'case "$*" in\n'
            '  "--failed --no-legend --plain")\n'
            '    exit 0 ;;\n'
            '  "show -p ActiveState --value omarchy-vendor-firmware.service")\n'
            '    printf "active\\n" ;;\n'
            '  "show -p Result --value omarchy-vendor-firmware.service")\n'
            '    printf "success\\n" ;;\n'
            '  "show -p LoadState --value omarchy-vendor-firmware.service")\n'
            '    printf "loaded\\n" ;;\n'
            '  "show -p LoadState --value speakersafetyd.service")\n'
            '    printf "loaded\\n" ;;\n'
            '  "show -p Result --value speakersafetyd.service")\n'
            '    printf "%s\\n" "$STUB_SPEAKERSAFETYD_RESULT" ;;\n'
            '  "is-active speakersafetyd.service")\n'
            '    printf "%s\\n" "$STUB_SPEAKERSAFETYD_STATE"\n'
            '    [ "$STUB_SPEAKERSAFETYD_STATE" = "active" ] ;;\n'
            '  "is-active speakerguardd-v2.service")\n'
            '    printf "%s\\n" "$STUB_SGV2_STATE"\n'
            '    [ "$STUB_SGV2_STATE" = "active" ] ;;\n'
            '  "is-active speakerguardd.service")\n'
            '    printf "%s\\n" "$STUB_SG_STATE"\n'
            '    [ "$STUB_SG_STATE" = "active" ] ;;\n'
            '  "show -p StatusText --value speakerguardd-v2.service")\n'
            '    if [ "$STUB_SGV2_STATUS_RC" -ne 0 ]; then\n'
            '      printf "Failed to get properties: Transport endpoint is not connected\\n" >&2\n'
            '      exit "$STUB_SGV2_STATUS_RC"\n'
            '    fi\n'
            '    printf "%s\\n" "$STUB_SGV2_STATUS" ;;\n'
            '  *)\n'
            '    printf "unexpected systemctl args: %s\\n" "$*" >&2\n'
            '    exit 99 ;;\n'
            'esac\n',
        )

    def run_mac_check(
        self,
        *,
        speakersafetyd: str = "inactive",
        speakersafetyd_result: str = "success",
        speakerguardd_v2: str = "inactive",
        speakerguardd: str = "inactive",
        sgv2_status: str = "",
        sgv2_status_rc: int = 0,
    ) -> tuple[int, str]:
        env = self.base_env({
            "STUB_SPEAKERSAFETYD_STATE": speakersafetyd,
            "STUB_SPEAKERSAFETYD_RESULT": speakersafetyd_result,
            "STUB_SGV2_STATE": speakerguardd_v2,
            "STUB_SG_STATE": speakerguardd,
            "STUB_SGV2_STATUS": sgv2_status,
            "STUB_SGV2_STATUS_RC": str(sgv2_status_rc),
        })
        done = subprocess.run(
            [BASH, bundled.script_path("mac-check")],
            env=env,
            capture_output=True,
            text=True,
            timeout=15,
            check=False,
        )
        self.assertEqual(done.stderr, "", f"unexpected stderr from mac-check: {done.stderr!r}")
        matches = [line for line in done.stdout.splitlines() if len(line.split()) >= 2 and line.split()[1] == "speakersafetyd"]
        self.assertEqual(len(matches), 1, f"expected one speakersafetyd line in:\n{done.stdout}")
        return done.returncode, matches[0]

    def test_speakerguardd_v2_supervising_passes(self):
        rc, line = self.run_mac_check(speakerguardd_v2="active", sgv2_status="supervising")
        self.assertEqual(rc, 0)
        self.assertEqual(line, "PASS  speakersafetyd   speakerguardd-v2 is active (in-graph speaker protection)")

    def test_speakerguardd_v2_waiting_fails_and_reports_status(self):
        rc, line = self.run_mac_check(speakerguardd_v2="active", sgv2_status="waiting for the speaker card")
        self.assertEqual(rc, 1)
        self.assertEqual(
            line,
            "FAIL  speakersafetyd   speakerguardd-v2 is active but status is waiting for the speaker card (expected supervising)",
        )

    def test_speakerguardd_v2_failed_status_query_fails_never_passes(self):
        rc, line = self.run_mac_check(speakerguardd_v2="active", sgv2_status_rc=1)
        self.assertEqual(rc, 1)
        self.assertEqual(
            line,
            "FAIL  speakersafetyd   speakerguardd-v2 is active but status is unknown (expected supervising)",
        )

    def test_all_three_services_inactive_fails(self):
        rc, line = self.run_mac_check()
        self.assertEqual(rc, 1)
        self.assertEqual(line, "FAIL  speakersafetyd   speakersafetyd is inactive")

    def test_speakerguardd_v2_inactive_with_supervising_status_still_fails(self):
        rc, line = self.run_mac_check(speakerguardd_v2="inactive", sgv2_status="supervising")
        self.assertEqual(rc, 1)
        self.assertEqual(line, "FAIL  speakersafetyd   speakersafetyd is inactive")

    def test_no_usable_profile_is_skipped(self):
        rc, line = self.run_mac_check(speakersafetyd_result="exec-condition")
        self.assertEqual(rc, 0)
        self.assertEqual(line, "SKIP  speakersafetyd   speakersafetyd was skipped: it has no usable profile for this Mac")

    def test_failed_guard_is_not_hidden_by_a_skipped_profile(self):
        for name, unit in (("speakerguardd_v2", "speakerguardd-v2"), ("speakerguardd", "speakerguardd")):
            with self.subTest(unit=unit):
                rc, line = self.run_mac_check(speakersafetyd_result="exec-condition", **{name: "failed"})
                self.assertEqual(rc, 1)
                self.assertEqual(line, f"FAIL  speakersafetyd   {unit} is failed")

    def test_speakersafetyd_active_passes(self):
        rc, line = self.run_mac_check(speakersafetyd="active")
        self.assertEqual(rc, 0)
        self.assertEqual(line, "PASS  speakersafetyd   speakersafetyd is active")


@unittest.skipUnless(os.name == "posix" and BASH is not None, "needs POSIX with bash 4.2+")
class AppleAudioCheckTest(_VendorScriptHarness):
    def setUp(self):
        super().setUp()
        self.link_tool("bash", BASH)
        for tool in ("grep", "sort", "tail", "tr", "wc"):
            self.link_tool(tool)

        self.write_stub("id", 'printf "1000\\n"\n')
        self.write_stub("find", "exit 0\n")
        self.write_stub("sudo", "exit 1\n")
        self.write_stub("pacman", "exit 0\n")
        self.write_stub("pw-dump", 'printf "[]\\n"\n')
        self.write_stub("python3", "exit 1\n")
        self.write_stub(
            "journalctl",
            'case "$*" in\n'
            '  "-k -b --no-pager -q")\n'
            '    if [ -n "$STUB_KERNEL_LOG" ]; then\n'
            '      printf "%s\\n" "$STUB_KERNEL_LOG"\n'
            '    fi\n'
            '    exit 0 ;;\n'
            '  "--user -b -u omarchy-asahi-mic.service --no-pager")\n'
            '    exit 0 ;;\n'
            '  *)\n'
            '    printf "unexpected journalctl args: %s\\n" "$*" >&2\n'
            '    exit 99 ;;\n'
            'esac\n',
        )
        self.write_stub(
            "pactl",
            'case "$*" in\n'
            '  "list short sinks")\n'
            '    if [ -n "$STUB_SINKS" ]; then\n'
            '      printf "%s\\n" "$STUB_SINKS"\n'
            '    fi\n'
            '    exit 0 ;;\n'
            '  "get-default-source")\n'
            '    printf "sgv2.mic.j704\\n"\n'
            '    exit 0 ;;\n'
            '  *)\n'
            '    printf "unexpected pactl args: %s\\n" "$*" >&2\n'
            '    exit 99 ;;\n'
            'esac\n',
        )
        self.write_stub(
            "systemctl",
            'case "$*" in\n'
            '  "is-enabled --quiet speakersafetyd"|"is-active --quiet speakersafetyd")\n'
            '    [ "$STUB_SPEAKERSAFETYD_STATE" = "active" ] ;;\n'
            '  "is-active --quiet speakerguardd-v2.service")\n'
            '    [ "$STUB_SGV2_STATE" = "active" ] ;;\n'
            '  "show -p StatusText --value speakerguardd-v2.service")\n'
            '    if [ "$STUB_SGV2_STATUS_RC" -ne 0 ]; then\n'
            '      printf "Failed to get properties: Transport endpoint is not connected\\n" >&2\n'
            '      exit "$STUB_SGV2_STATUS_RC"\n'
            '    fi\n'
            '    printf "%s\\n" "$STUB_SGV2_STATUS" ;;\n'
            '  "--user is-active --quiet omarchy-asahi-mic.service")\n'
            '    exit 0 ;;\n'
            '  *)\n'
            '    printf "unexpected systemctl args: %s\\n" "$*" >&2\n'
            '    exit 99 ;;\n'
            'esac\n',
        )

    def run_audio_check(
        self,
        *,
        kernel_log: str = "",
        speakersafetyd: str = "inactive",
        speakerguardd_v2: str = "inactive",
        sgv2_status: str = "",
        sgv2_status_rc: int = 0,
        sinks: str = "",
    ) -> dict[str, str]:
        env = self.base_env({
            "STUB_KERNEL_LOG": kernel_log,
            "STUB_SPEAKERSAFETYD_STATE": speakersafetyd,
            "STUB_SGV2_STATE": speakerguardd_v2,
            "STUB_SGV2_STATUS": sgv2_status,
            "STUB_SGV2_STATUS_RC": str(sgv2_status_rc),
            "STUB_SINKS": sinks,
        })
        done = subprocess.run(
            [BASH, bundled.script_path("apple-audio-check"), "--no-sound"],
            env=env,
            capture_output=True,
            text=True,
            timeout=15,
            check=False,
        )
        self.assertEqual(done.stderr, "", f"unexpected stderr from apple-audio-check.sh: {done.stderr!r}")
        results: dict[str, str] = {}
        for line in done.stdout.splitlines():
            if line.startswith(("PASS ", "FAIL ")):
                status, description = line.split(" ", 1)
                results[description] = status
        return results

    def test_speakerguardd_v2_supervising_and_sgv2_voicing_sink_both_pass(self):
        results = self.run_audio_check(
            speakerguardd_v2="active",
            sgv2_status="supervising",
            sinks="42\tsgv2.voicing.j704\tPipeWire\tfloat32le 6ch 48000Hz\tIDLE",
        )
        self.assertEqual(results["speaker amps unlocked this boot"], "PASS")
        self.assertEqual(results["speaker DSP sink present"], "PASS")

    def test_speakerguardd_v2_waiting_fails_speaker_amps_unlocked(self):
        results = self.run_audio_check(
            speakerguardd_v2="active",
            sgv2_status="waiting for the speaker card",
            sinks="42\tsgv2.voicing.j704\tPipeWire\tfloat32le 6ch 48000Hz\tIDLE",
        )
        self.assertEqual(results["speaker amps unlocked this boot"], "FAIL")

    def test_speakerguardd_v2_failed_status_query_fails_speaker_amps_unlocked(self):
        results = self.run_audio_check(
            speakerguardd_v2="active",
            sgv2_status_rc=1,
            sinks="42\tsgv2.voicing.j704\tPipeWire\tfloat32le 6ch 48000Hz\tIDLE",
        )
        self.assertEqual(results["speaker amps unlocked this boot"], "FAIL")

    def test_speakerguardd_v2_inactive_fails_speaker_amps_unlocked(self):
        results = self.run_audio_check(
            speakerguardd_v2="inactive",
            sgv2_status="supervising",
            sinks="42\tsgv2.voicing.j704\tPipeWire\tfloat32le 6ch 48000Hz\tIDLE",
        )
        self.assertEqual(results["speaker amps unlocked this boot"], "FAIL")

    def test_non_dsp_sinks_fail_speaker_dsp_sink_present(self):
        for sinks in (
            "42\talsa_output.platform-sound.stereo-fallback\tPipeWire\ts32le 2ch 48000Hz\tSUSPENDED",
            "42\tsgv2XvoicingXj704\tPipeWire\tfloat32le 6ch 48000Hz\tIDLE",
        ):
            with self.subTest(sinks=sinks):
                results = self.run_audio_check(
                    speakerguardd_v2="active",
                    sgv2_status="supervising",
                    sinks=sinks,
                )
                self.assertEqual(results["speaker DSP sink present"], "FAIL")

    def test_legacy_kernel_unlock_and_convolver_sink_both_pass(self):
        results = self.run_audio_check(
            kernel_log="kernel: snd-soc-macaudio sound: Speaker volumes unlocked",
            speakersafetyd="active",
            sinks="42\taudio_effect.j416-convolver\tPipeWire\tfloat32le 2ch 48000Hz\tIDLE",
        )
        self.assertEqual(results["speaker amps unlocked this boot"], "PASS")
        self.assertEqual(results["speaker DSP sink present"], "PASS")


if __name__ == "__main__":
    unittest.main()
