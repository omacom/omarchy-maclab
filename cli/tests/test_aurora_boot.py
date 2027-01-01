"""Direct tests for aurora-boot fallback in the vendored mac-check script.

Runs the bundled mac-check script under bash with an isolated PATH of stubbed
system commands and a temporary hardware root (OMARCHY_HARDWARE_ROOT), so no
test talks to real systemd, runs host boot checks, or reads host files.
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


@unittest.skipUnless(os.name == "posix" and BASH is not None, "needs POSIX with bash 4.2+")
class MacCheckAuroraBootTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="maclab-aurora-boot-")
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.bin_dir = os.path.join(self.tmp, "bin")
        self.root_dir = os.path.join(self.tmp, "root")
        self.runtime_dir = os.path.join(self.tmp, "run")
        self.home_dir = os.path.join(self.tmp, "home")
        for directory in (self.bin_dir, self.root_dir, self.runtime_dir, self.home_dir):
            os.makedirs(directory, exist_ok=True)

        for tool in ("awk", "basename", "cat", "env", "find", "grep", "head", "sed", "sha256sum", "sort", "tail", "tr", "true"):
            self.link_tool(tool)

        self.write_root_file("proc/device-tree/compatible", b"apple,j704\0apple,t8142\0apple,arm-platform\0")
        self.write_root_file("proc/device-tree/model", b"Apple MacBook Pro (14-inch, M5, 2025)\0")
        self.write_root_file("proc/stat", "btime 1700000000\n")
        self.write_root_file("proc/asound/cards", " 0 [AppleJ704      ]: AppleJ704 - AppleJ704\n")
        self.write_root_file("usr/lib/modules/7.3.0-aurora/pkgbase", "linux-aurora\n")
        self.write_root_file("usr/lib/modules/7.3.0-aurora/vmlinuz", b"")
        self.write_root_file("boot/efi/EFI/Linux/omarchy_linux-aurora.efi", "uki\n")
        self.write_root_file("boot/efi/limine.conf", "limine\n")
        self.write_root_file("boot/efi/m1n1/boot.bin", "m1n1\n")
        self.write_root_file("boot/vmlinuz-linux-aurora", "vmlinuz\n")
        self.write_root_file("boot/grub/grub.cfg", "grub\n")

        self.write_stub("id", 'printf "1000\\n"\n')
        self.write_stub(
            "uname",
            'case "$1" in\n'
            '  -m) printf "aarch64\\n" ;;\n'
            '  -r) printf "7.3.0-aurora\\n" ;;\n'
            '  *) exit 99 ;;\n'
            'esac\n',
        )
        self.write_stub(
            "sudo",
            '[[ ${1:-} == "-n" ]] && shift\n'
            '(( ${STUB_SUDO:-1} )) || exit 1\n'
            'exec "$@"\n',
        )
        self.write_stub("findmnt", '[[ ${*: -1} == */boot/efi ]] && printf "vfat\\n"\n')
        self.write_stub(
            "pacman",
            'case "$1" in\n'
            '  -Qqo) printf "linux-aurora\\n" ;;\n'
            '  -Q) printf "%s 7.3.0-1\\n" "$2" ;;\n'
            '  -Qq) ;;\n'
            '  -Si) printf "Repository      : aurora\\n" ;;\n'
            '  *) exit 99 ;;\n'
            'esac\n',
        )
        self.write_stub("pacman-conf", 'printf "aurora\\ncore\\nextra\\nalarm\\n"\n')
        self.write_stub("nmcli", 'printf "wlan0:wifi:connected\\n"\n')
        self.write_stub("NetworkManager", 'printf "wifi.backend=iwd\\n"\n')
        self.write_stub("timeout", 'shift\nexec "$@"\n')
        self.write_stub("bluetoothctl", 'printf "Controller 00:00:00:00:00:00\\n\\tPowered: yes\\n"\n')
        self.write_stub("coredumpctl", "exit 0\n")
        self.write_stub("jq", "exit 0\n")
        self.write_stub(
            "systemctl",
            'case "$*" in\n'
            '  "--failed --no-legend --plain") exit 0 ;;\n'
            '  "show -p LoadState --value omarchy-vendor-firmware.service") printf "loaded\\n" ;;\n'
            '  "show -p ActiveState --value omarchy-vendor-firmware.service") printf "active\\n" ;;\n'
            '  "show -p Result --value omarchy-vendor-firmware.service") printf "success\\n" ;;\n'
            '  "is-active speakersafetyd.service") printf "active\\n" ;;\n'
            '  *) exit 1 ;;\n'
            'esac\n',
        )

    def link_tool(self, name: str) -> None:
        target = shutil.which(name)
        if target is None:
            self.skipTest(f"missing host utility {name}")
        os.symlink(target, os.path.join(self.bin_dir, name))

    def write_stub(self, name: str, body: str) -> None:
        path = os.path.join(self.bin_dir, name)
        with open(path, "w", encoding="utf-8") as fh:
            fh.write(f"#!{BASH}\n{body}")
        os.chmod(path, stat.S_IRWXU)

    def write_root_file(self, relpath: str, content: str | bytes, executable: bool = False) -> str:
        path = os.path.join(self.root_dir, relpath)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        mode = "wb" if isinstance(content, bytes) else "w"
        with open(path, mode) as fh:
            fh.write(content)
        if executable:
            os.chmod(path, stat.S_IRWXU)
        return path

    def run_mac_check(self, extra_env: dict[str, str] | None = None) -> list[str]:
        script = bundled.script_path("mac-check")
        env = {
            "PATH": self.bin_dir,
            "HOME": self.home_dir,
            "XDG_RUNTIME_DIR": self.runtime_dir,
            "OMARCHY_HARDWARE_ROOT": self.root_dir,
        }
        if extra_env:
            env.update(extra_env)
        proc = subprocess.run([BASH, str(script)], env=env, capture_output=True, text=True, check=False)
        return proc.stdout.splitlines()

    def test_missing_both_boot_checks_fails_and_defaults_to_grub(self):
        lines = self.run_mac_check()
        self.assertIn("FAIL  boot-check       omarchy-apple-silicon-boot-check is not installed", lines)
        self.assertIn(f"INFO  boot-loader      GRUB, ESP {self.root_dir}/boot/efi", lines)

    def test_aurora_boot_update_verify_passes_and_limine_gate_selects_limine(self):
        self.write_root_file(
            "usr/lib/omarchy/aurora-boot/update-verify",
            f"#!{BASH}\nexit 0\n",
            executable=True,
        )
        self.write_root_file("var/lib/omarchy/limine.enabled", "")
        self.write_root_file("etc/default/limine", 'KERNEL_CMDLINE[default]="root=UUID=test"\n')
        lines = self.run_mac_check()
        self.assertIn("PASS  boot-check       aurora-boot update-verify passed", lines)
        self.assertIn(f"INFO  boot-loader      Limine, ESP {self.root_dir}/boot/efi", lines)

    def test_aurora_boot_update_verify_skips_without_sudo(self):
        self.write_root_file(
            "usr/lib/omarchy/aurora-boot/update-verify",
            f"#!{BASH}\necho should-not-run >&2\nexit 1\n",
            executable=True,
        )
        lines = self.run_mac_check({"STUB_SUDO": "0"})
        self.assertIn("SKIP  boot-check       needs passwordless sudo", lines)

    def test_aurora_boot_update_verify_failure_surfaces_reason(self):
        self.write_root_file(
            "usr/lib/omarchy/aurora-boot/update-verify",
            f"#!{BASH}\necho 'missing boot-ctxr.bin' >&2\nexit 1\n",
            executable=True,
        )
        lines = self.run_mac_check()
        self.assertIn("FAIL  boot-check       missing boot-ctxr.bin", lines)

    def test_silent_aurora_boot_update_verify_failure_has_a_default_reason(self):
        self.write_root_file(
            "usr/lib/omarchy/aurora-boot/update-verify",
            f"#!{BASH}\nexit 1\n",
            executable=True,
        )
        lines = self.run_mac_check()
        self.assertIn("FAIL  boot-check       aurora-boot update-verify failed", lines)

    def test_omarchy_boot_check_takes_precedence_over_aurora_boot(self):
        sentinel = os.path.join(self.tmp, "aurora-called")
        self.write_stub(
            "omarchy-apple-silicon-boot-check",
            'printf "Apple Silicon boot check: canonical ok\\n"\n',
        )
        self.write_root_file(
            "usr/lib/omarchy/aurora-boot/update-verify",
            f"#!{BASH}\nprintf called >'{sentinel}'\nexit 1\n",
            executable=True,
        )
        lines = self.run_mac_check()
        self.assertIn("PASS  boot-check       canonical ok", lines)
        self.assertFalse(os.path.exists(sentinel))

    def test_failing_omarchy_boot_check_does_not_fall_back_to_aurora_boot(self):
        sentinel = os.path.join(self.tmp, "aurora-called")
        self.write_stub(
            "omarchy-apple-silicon-boot-check",
            'printf "Apple Silicon boot check: canonical failed\\n" >&2\nexit 1\n',
        )
        self.write_root_file(
            "usr/lib/omarchy/aurora-boot/update-verify",
            f"#!{BASH}\nprintf called >'{sentinel}'\nexit 0\n",
            executable=True,
        )
        lines = self.run_mac_check()
        self.assertIn("FAIL  boot-check       canonical failed", lines)
        self.assertFalse(os.path.exists(sentinel))

    def test_omarchy_limine_active_nonzero_overrides_limine_gate_files(self):
        self.write_stub("omarchy-mac-limine-active", "exit 1\n")
        self.write_root_file("var/lib/omarchy/limine.enabled", "")
        self.write_root_file("etc/default/limine", 'KERNEL_CMDLINE[default]="root=UUID=test"\n')
        lines = self.run_mac_check()
        self.assertIn(f"INFO  boot-loader      GRUB, ESP {self.root_dir}/boot/efi", lines)


if __name__ == "__main__":
    unittest.main()
