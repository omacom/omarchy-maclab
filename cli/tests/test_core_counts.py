"""The report can identify a Configuration without raw kernel text."""

import copy
import json
import unittest
from pathlib import Path

from omarchy_m_test import hwread
from omarchy_m_test.host import CommandResult, HARDWARE_SNAPSHOT
from tests.corpus import CORPUS
from tests.schema_validator import errors
from tests.test_core_checks import M2_MAX, answer, run
from tests.test_seam_a import SCHEMA


class Boot:
    def __init__(self, log, present=None, cmdline=None):
        self.log = log
        self.present = present
        self.cmdline = cmdline

    def read_file(self, path):
        if path == "/sys/devices/system/cpu/present" and self.present:
            return self.present.encode()
        if path == "/proc/cmdline" and self.cmdline:
            return self.cmdline.encode()
        raise FileNotFoundError(path)

    def run(self, argv):
        if argv != ["journalctl", "--dmesg", "--boot=0", "--no-pager"]:
            raise AssertionError(argv)
        return CommandResult(0, self.log, "")


class CoreCountTest(unittest.TestCase):
    def test_recorded_boot_logs(self):
        for name, cpu, gpu in (
            ("m1-pro-converged", 10, 16), ("m1-pro-converged-fresh", 10, 16),
            ("m2-max-converged", 12, 30), ("m2-max-image2", 12, 30),
        ):
            with self.subTest(name=name):
                boot = Boot((Path(CORPUS) / name / "kernel.log").read_text(encoding="utf-8", errors="replace"))
                self.assertEqual(hwread.collect(boot, "cores"),
                                 {"observed": True, "cpu_cores": cpu, "gpu_cores": gpu})

    def test_known_drivers_use_active_cores(self):
        for driver, want in [
            ("asahi 406400000.gpu: Number of cores: 40\nasahi 406400000.gpu:   Active cores: 30", 30),
            ("aurora 406400000.gpu:   Active cores: 16", 16),
            ("aurora 292400000.gpu: G15G: T8122 revision 2.0 identity admitted (8 active / 10 slots)", 8),
            ("aurora-g15 292400000.gpu: T6030 G15S: cores enabled per cluster: [9, 9]", 18),
            ("aurora-g16 302600000.gpu: T8132: 10 cores enabled", 10),
            ("aurora 28a600000.gpu: Core masks: [\n  0xfffff,\n  0x0,\n  0x0,\n]", 20),
            ("aurora 28a600000.gpu: Core masks: [0xffffffff, 0xff]", 40),
        ]:
            with self.subTest(driver=driver):
                boot = Boot("private-host kernel: smp: Brought up 1 node, 10 CPUs\nkernel: " + driver, "0-7,10-13\n")
                self.assertEqual(hwread.collect(boot, "cores"), {"observed": True, "cpu_cores": 12, "gpu_cores": want})

    def test_missing_malformed_or_contradictory_counts(self):
        for message in ("Number of cores: 40", "Core masks: [0xffff,", "Core masks: [0xf, broken]",
                        "Core masks: [0x0]"):
            boot = Boot("aurora 100.gpu: " + message, "0-99999")
            self.assertEqual(hwread.collect(boot, "cores"), {"observed": True})
        boot = Boot("smp: Brought up 1 node, 12 CPUs\n")
        self.assertEqual(hwread.collect(boot, "cores"), {"observed": True, "cpu_cores": 12})

    def test_contradictory_cpu_fallback_keeps_only_the_gpu(self):
        boot = Boot("smp: Brought up 1 node, 10 CPUs\nsmp: Brought up 1 node, 12 CPUs\naurora 100.gpu: Active cores: 16")
        self.assertEqual(hwread.collect(boot, "cores"), {"observed": True, "gpu_cores": 16, "core_conflict": True})

    def test_conflict_blocks_inference_even_with_known_cpu(self):
        for message in ("Active cores: 16", "Core masks: [0x1]"):
            boot = Boot("aurora 100.gpu: " + message + "\naurora 100.gpu: Core masks: [0xff]", "0-9")
            facts = hwread.collect(boot, "cores")
            self.assertEqual(facts, {"observed": True, "cpu_cores": 10, "core_conflict": True})
            rec = copy.deepcopy(M2_MAX)
            answer(rec, [HARDWARE_SNAPSHOT, "cores"], stdout=json.dumps(facts))
            _, _, report = run(rec)
            self.assertIs(report["machine"]["core_conflict"], True)
            self.assertEqual(errors(SCHEMA, report), [])

    def test_counts_reach_the_public_report_without_extra_snapshot_data(self):
        rec = copy.deepcopy(M2_MAX)
        facts = {"observed": True, "cpu_cores": 12, "gpu_cores": 30, "raw": "private"}
        answer(rec, [HARDWARE_SNAPSHOT, "cores"], stdout=json.dumps(facts))
        _, _, report = run(rec)
        machine = report["machine"]
        self.assertEqual((machine["cpu_cores"], machine["gpu_cores"]), (12, 30))
        self.assertNotIn("raw", machine)
        self.assertEqual(errors(SCHEMA, report), [])
        machine["board"] = "k114s"
        self.assertEqual(errors(SCHEMA, report), [])
        for value in (0, -1, 257, "12", 12.5):
            machine["cpu_cores"] = value
            self.assertTrue(errors(SCHEMA, report), value)

    def test_old_recordings_remain_unknown(self):
        _, _, report = run(M2_MAX)
        self.assertNotIn("cpu_cores", report["machine"])
        self.assertNotIn("gpu_cores", report["machine"])

    def test_cpu_limiting_cmdline_does_not_report_capped_count(self):
        # Positive maxcpus= (including quoted) keeps /sys/devices/system/cpu/present accurate,
        # but invalidates a binding smp fallback.
        for param in ("maxcpus=10", 'maxcpus="10"'):
            with self.subTest(param=param):
                boot = Boot(f"Kernel command line: root=UUID=x {param}\nsmp: Brought up 1 node, 10 CPUs\nasahi 406400000.gpu: Active cores: 30\n",
                            present="0-11\n", cmdline=f"root=UUID=x {param}\n")
                self.assertEqual(hwread.collect(boot, "cores"), {"observed": True, "cpu_cores": 12, "gpu_cores": 30})
                boot_no_present = Boot(f"Kernel command line: root=UUID=x {param}\nsmp: Brought up 1 node, 10 CPUs\nasahi 406400000.gpu: Active cores: 30\n")
                self.assertEqual(hwread.collect(boot_no_present, "cores"), {"observed": True, "gpu_cores": 30})
        # Nonbinding limits strictly above observed CPUs do not drop valid counts or set conflict.
        boot_nonbinding = Boot("Kernel command line: root=UUID=x nr_cpus=64\nsmp: Brought up 1 node, 12 CPUs\nasahi 406400000.gpu: Active cores: 30\n",
                               present="0-11\n", cmdline="root=UUID=x nr_cpus=64\n")
        self.assertEqual(hwread.collect(boot_nonbinding, "cores"), {"observed": True, "cpu_cores": 12, "gpu_cores": 30})
        boot_nonbinding_fallback = Boot("Kernel command line: root=UUID=x nr_cpus=64\nsmp: Brought up 1 node, 12 CPUs\nasahi 406400000.gpu: Active cores: 30\n")
        self.assertEqual(hwread.collect(boot_nonbinding_fallback, "cores"), {"observed": True, "cpu_cores": 12, "gpu_cores": 30})
        # Present-limiting params (nr_cpus, hyphenated nr-cpus, possible-cpus, nosmp, maxcpus=0,
        # or limits after a quoted "--") cap /sys/devices/system/cpu/present and cpufreq related_cpus
        # on ARM64, so omit cpu_cores and mark core_conflict to stop scaling inference.
        for param, present in (
            ("nr_cpus=8", "0-7\n"),
            ("nr-cpus=8", "0-7\n"),
            ('label="x -- y" nr_cpus=8', "0-7\n"),
            ('"nr_cpus=8"', "0-7\n"),
            ("nr_cpus=8 nr_cpus=64", "0-7\n"),
            ("possible-cpus=8", "0-7\n"),
            ("nosmp", "0\n"),
            ("maxcpus=0", "0\n"),
        ):
            with self.subTest(param=param):
                boot_lim = Boot("smp: Brought up 1 node, 1 CPU\nasahi 406400000.gpu: Active cores: 30\n",
                                present=present, cmdline=f"root=UUID=x {param}\n")
                self.assertEqual(hwread.collect(boot_lim, "cores"),
                                 {"observed": True, "gpu_cores": 30, "core_conflict": True})
        # Wrapped Kernel command line keeps "--" across continuation lines so init args aren't limits.
        boot_wrapped = Boot("Kernel command line: quiet -- \nKernel command line: nr_cpus=8\nsmp: Brought up 1 node, 12 CPUs\n")
        self.assertEqual(hwread.collect(boot_wrapped, "cores"), {"observed": True, "cpu_cores": 12})
