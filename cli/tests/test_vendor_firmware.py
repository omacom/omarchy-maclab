"""Direct tests for vendor-firmware detection in the vendored mac-check script.

Runs the bundled mac-check script under bash with an isolated PATH of stubbed
system commands and a temporary hardware root (OMARCHY_HARDWARE_ROOT), so no
test talks to real systemd or reads host files under /proc, /usr or /run.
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
MANIFEST_RELPATH = "run/aurora-firmware/vendorfw/.vendorfw.manifest"


@unittest.skipUnless(os.name == "posix" and BASH is not None, "needs POSIX with bash 4.2+")
class MacCheckVendorFirmwareTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="maclab-vendor-firmware-")
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.bin_dir = os.path.join(self.tmp, "bin")
        self.root_dir = os.path.join(self.tmp, "root")
        self.runtime_dir = os.path.join(self.tmp, "run")
        self.home_dir = os.path.join(self.tmp, "home")
        for directory in (self.bin_dir, self.root_dir, self.runtime_dir, self.home_dir):
            os.makedirs(directory, exist_ok=True)

        for tool in ("awk", "basename", "cat", "env", "grep", "head", "sed", "sort", "tail", "tr"):
            self.link_tool(tool)

        self.write_root_file("proc/device-tree/compatible", b"apple,j704\0apple,t6041\0apple,arm-platform\0")
        self.write_root_file("proc/device-tree/model", b"Apple MacBook Pro (14-inch, M5, 2025)\0")
        self.write_root_file("proc/stat", "btime 1700000000\n")
        self.write_root_file("proc/asound/cards", " 0 [AppleJ704      ]: AppleJ704 - AppleJ704\n")
        self.write_root_file("usr/lib/modules/7.3.0-aurora/pkgbase", "linux-aurora\n")
        self.write_root_file("usr/lib/modules/7.3.0-aurora/vmlinuz", b"")

        self.write_stub("id", 'printf "1000\\n"\n')
        self.write_stub(
            "uname",
            'case "$1" in\n'
            '  -m) printf "aarch64\\n" ;;\n'
            '  -r) printf "7.3.0-aurora\\n" ;;\n'
            '  *) printf "unexpected uname args: %s\\n" "$*" >&2; exit 99 ;;\n'
            'esac\n',
        )
        self.write_stub("sudo", "exit 1\n")
        self.write_stub("findmnt", "exit 1\n")
        self.write_stub("omarchy-apple-silicon-boot-check", "exit 0\n")
        self.write_stub(
            "pacman",
            'case "$1" in\n'
            '  -Qqo) printf "linux-aurora\\n" ;;\n'
            '  -Q) printf "%s 7.3.0-1\\n" "$2" ;;\n'
            '  -Qq) ;;\n'
            '  -Si) printf "Repository      : omarchy\\n" ;;\n'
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
            '  "show -p LoadState --value omarchy-vendor-firmware.service")\n'
            '    printf "%s\\n" "$STUB_VF_LOAD" ;;\n'
            '  "show -p ActiveState --value omarchy-vendor-firmware.service")\n'
            '    printf "%s\\n" "$STUB_VF_STATE" ;;\n'
            '  "show -p Result --value omarchy-vendor-firmware.service")\n'
            '    printf "%s\\n" "$STUB_VF_RESULT" ;;\n'
            '  "show -p LoadState --value aurora-peripherals.service")\n'
            '    printf "%s\\n" "$STUB_AURORA_LOAD" ;;\n'
            '  "show -p ActiveState --value aurora-peripherals.service")\n'
            '    printf "%s\\n" "$STUB_AURORA_STATE" ;;\n'
            '  "show -p Result --value aurora-peripherals.service")\n'
            '    printf "%s\\n" "$STUB_AURORA_RESULT" ;;\n'
            '  "is-active speakersafetyd.service")\n'
            '    printf "active\\n" ;;\n'
            '  "is-active speakerguardd-v2.service"|"is-active speakerguardd.service")\n'
            '    printf "inactive\\n"\n'
            '    exit 3 ;;\n'
            '  *)\n'
            '    printf "unexpected systemctl args: %s\\n" "$*" >&2\n'
            '    exit 99 ;;\n'
            'esac\n',
        )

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

    def run_mac_check(
        self,
        *,
        vf_load: str = "not-found",
        vf_state: str = "inactive",
        vf_result: str = "success",
        aurora_load: str = "not-found",
        aurora_state: str = "inactive",
        aurora_result: str = "success",
    ) -> tuple[int, str]:
        env = {
            "PATH": self.bin_dir,
            "HOME": self.home_dir,
            "LC_ALL": "C",
            "OMARCHY_HARDWARE_ROOT": self.root_dir,
            "XDG_RUNTIME_DIR": self.runtime_dir,
            "STUB_VF_LOAD": vf_load,
            "STUB_VF_STATE": vf_state,
            "STUB_VF_RESULT": vf_result,
            "STUB_AURORA_LOAD": aurora_load,
            "STUB_AURORA_STATE": aurora_state,
            "STUB_AURORA_RESULT": aurora_result,
        }
        done = subprocess.run(
            [BASH, bundled.script_path("mac-check")],
            env=env,
            capture_output=True,
            text=True,
            timeout=15,
            check=False,
        )
        self.assertEqual(done.stderr, "", f"unexpected stderr from mac-check: {done.stderr!r}")
        matches = [
            line for line in done.stdout.splitlines()
            if len(line.split()) >= 2 and line.split()[1] == "vendor-firmware"
        ]
        self.assertEqual(len(matches), 1, f"expected one vendor-firmware line in:\n{done.stdout}")
        return done.returncode, matches[0]

    def test_omarchy_vendor_firmware_loaded_active_success_takes_precedence(self):
        self.write_root_file(MANIFEST_RELPATH, "apple/firmware.bin\n")
        rc, line = self.run_mac_check(
            vf_load="loaded",
            vf_state="active",
            vf_result="success",
            aurora_load="loaded",
            aurora_state="active",
            aurora_result="success",
        )
        self.assertEqual(rc, 0)
        self.assertEqual(line, "PASS  vendor-firmware  omarchy-vendor-firmware.service finished in this boot")

    def test_omarchy_vendor_firmware_loaded_failed_takes_precedence_over_healthy_aurora(self):
        self.write_root_file(MANIFEST_RELPATH, "apple/firmware.bin\n")
        rc, line = self.run_mac_check(
            vf_load="loaded",
            vf_state="failed",
            vf_result="exit-code",
            aurora_load="loaded",
            aurora_state="active",
            aurora_result="success",
        )
        self.assertEqual(rc, 1)
        self.assertEqual(line, "FAIL  vendor-firmware  omarchy-vendor-firmware.service is failed/exit-code")

    def test_aurora_peripherals_active_success_with_non_empty_manifest_passes(self):
        self.write_root_file(MANIFEST_RELPATH, "apple/firmware.bin\n")
        rc, line = self.run_mac_check(
            vf_load="not-found",
            aurora_load="loaded",
            aurora_state="active",
            aurora_result="success",
        )
        self.assertEqual(rc, 0)
        self.assertEqual(line, "PASS  vendor-firmware  aurora-peripherals.service finished in this boot")

    def test_aurora_peripherals_active_success_without_manifest_fails(self):
        rc, line = self.run_mac_check(
            vf_load="not-found",
            aurora_load="loaded",
            aurora_state="active",
            aurora_result="success",
        )
        self.assertEqual(rc, 1)
        self.assertEqual(line, "FAIL  vendor-firmware  aurora-peripherals.service ran but vendor firmware manifest is missing")

    def test_aurora_peripherals_active_success_with_empty_manifest_fails(self):
        self.write_root_file(MANIFEST_RELPATH, b"")
        rc, line = self.run_mac_check(
            vf_load="not-found",
            aurora_load="loaded",
            aurora_state="active",
            aurora_result="success",
        )
        self.assertEqual(rc, 1)
        self.assertEqual(line, "FAIL  vendor-firmware  aurora-peripherals.service ran but vendor firmware manifest is missing")

    def test_aurora_peripherals_active_success_with_directory_manifest_fails(self):
        manifest_dir = os.path.join(self.root_dir, MANIFEST_RELPATH)
        os.makedirs(manifest_dir, exist_ok=True)
        with open(os.path.join(manifest_dir, "entry"), "w", encoding="utf-8") as f:
            f.write("not a regular manifest file\n")
        rc, line = self.run_mac_check(
            vf_load="not-found",
            aurora_load="loaded",
            aurora_state="active",
            aurora_result="success",
        )
        self.assertEqual(rc, 1)
        self.assertEqual(line, "FAIL  vendor-firmware  aurora-peripherals.service ran but vendor firmware manifest is missing")

    def test_aurora_peripherals_loaded_failed_fails(self):
        self.write_root_file(MANIFEST_RELPATH, "apple/firmware.bin\n")
        rc, line = self.run_mac_check(
            vf_load="not-found",
            aurora_load="loaded",
            aurora_state="failed",
            aurora_result="exit-code",
        )
        self.assertEqual(rc, 1)
        self.assertEqual(line, "FAIL  vendor-firmware  aurora-peripherals.service is failed/exit-code")

    def test_neither_unit_loaded_keeps_legacy_not_installed_failure(self):
        self.write_root_file(MANIFEST_RELPATH, "apple/firmware.bin\n")
        rc, line = self.run_mac_check(
            vf_load="not-found",
            aurora_load="not-found",
        )
        self.assertEqual(rc, 1)
        self.assertEqual(line, "FAIL  vendor-firmware  omarchy-vendor-firmware.service is not installed")


if __name__ == "__main__":
    unittest.main()
