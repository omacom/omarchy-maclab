"""Apple real-time clock inventory on Macs with an SMC clock and a separate PMU counter."""

import copy
import errno
import json
import unittest

from omarchy_m_test import hwread, inventory
from omarchy_m_test.host import HARDWARE_SNAPSHOT
from omarchy_m_test.recording import RecordedHost, RecordingHost
from tests.schema_validator import errors
from tests.test_core_checks import M1_PRO, answer, command, results, run
from tests.test_seam_a import SCHEMA
from tests.test_thermal import FakeSysfs


def clocks(smc, pmu="613216", selected="0"):
    root = "/sys/class/rtc"
    host = FakeSysfs({
        f"{root}/rtc0/name": "macsmc-rtc macsmc-rtc\n",
        f"{root}/rtc0/hctosys": selected,
        f"{root}/rtc0/since_epoch": smc,
        f"{root}/rtc1/name": "apple-pmu-rtc private-device-path",
        f"{root}/rtc1/hctosys": "0",
        f"{root}/rtc1/since_epoch": pmu,
    }, {root: ["rtc1", "rtc0"]})
    host.now = lambda: 1800000000
    return host


class ClockTest(unittest.TestCase):
    def test_invalid_smc_and_epoch_pmu_are_distinct_on_m1_max(self):
        host = clocks(OSError(errno.EINVAL, "private error"))
        self.assertEqual(hwread.collect(host, "rtc"), {"observed": True, "clocks": [
            {"device": "rtc0", "driver": "macsmc-rtc", "hctosys": "0", "reading": "invalid"},
            {"device": "rtc1", "driver": "apple-pmu-rtc", "hctosys": "0", "reading": "1970"},
        ]})
        self.assertEqual(len(host.reads), 6)

    def test_driver_identity_follows_the_device_not_the_number(self):
        host = clocks("0", "1800000001")
        host.files["/sys/class/rtc/rtc0/name"] = "apple-pmu-rtc pmic"
        host.files["/sys/class/rtc/rtc1/name"] = "macsmc-rtc macsmc-rtc"
        host.files["/sys/class/rtc/rtc1/hctosys"] = "1"
        found = hwread.collect(host, "rtc")["clocks"]
        self.assertEqual(found[0]["reading"], "1970")
        self.assertEqual(found[1], {"device": "rtc1", "driver": "macsmc-rtc", "hctosys": "1", "reading": "near"})

    def test_only_fixed_reading_categories_cross_the_host_boundary(self):
        for value, expected in [
            ("1799999700", "near"), ("1799999699", "behind"), ("1800000301", "ahead"),
            ("31535999", "1970"), ("31536000", "behind"), ("private", "unreadable"),
            ("9" * 5000, "unreadable"), (PermissionError("private"), "unreadable"),
            (TimeoutError(), "unreadable"), (FileNotFoundError(), "unreadable"),
        ]:
            with self.subTest(expected=expected):
                host = clocks(value, selected="private")
                host.dirs["/sys/class/rtc"] += ["rtc2", "../rtc3", "rtc4/private"]
                host.files["/sys/class/rtc/rtc2/name"] = "macsmc-rtc-extra private"
                found = hwread.collect(host, "rtc")
                self.assertEqual(found["clocks"][0]["reading"], expected)
                self.assertIsNone(found["clocks"][0]["hctosys"])
                self.assertEqual(len(found["clocks"]), 2)
                self.assertNotIn("private", json.dumps(found))
                self.assertNotIn("613216", json.dumps(found))
                self.assertEqual(host.reads[6:], ["/sys/class/rtc/rtc2/name"])

    def test_clock_facts_reach_the_report_without_changing_the_driver_verdict(self):
        rec = copy.deepcopy(M1_PRO)
        facts = hwread.collect(clocks(OSError(errno.EINVAL, "private")), "rtc")
        answer(rec, [HARDWARE_SNAPSHOT, "rtc"], stdout=json.dumps(facts))
        command(rec, inventory.KERNEL_CONFIG)["stdout"] += (
            '\nCONFIG_RTC_HCTOSYS=y\nCONFIG_RTC_HCTOSYS_DEVICE="rtc0"\n# CONFIG_RTC_SYSTOHC is not set\n')
        _, _, report = run(rec)
        self.assertEqual(errors(SCHEMA, report), [])
        actual = results(report)["hardware.drivers"]
        self.assertEqual(actual["status"], results(run(M1_PRO)[2])["hardware.drivers"]["status"])
        self.assertIn("rtc0 (macsmc-rtc): invalid time (EINVAL), hctosys=0", actual["evidence"])
        self.assertIn("rtc1 (apple-pmu-rtc): reads 1970, hctosys=0", actual["evidence"])
        self.assertIn("Kernel RTC settings: boot clock=rtc0, automatic writeback=off", actual["evidence"])

    def test_recording_replays_only_classified_readings(self):
        host = clocks("1800000001")
        host.hardware_snapshot = lambda area: hwread.collect(host, area)
        recorder = RecordingHost(host)
        facts = recorder.hardware_snapshot("rtc")
        self.assertEqual(recorder.files, {})
        self.assertEqual(recorder.dirs, {})
        for raw in ("private", "1800000001", "613216", "/sys/"):
            self.assertNotIn(raw, json.dumps(recorder.commands))
        replay = RecordedHost({"recording_version": 1, "commands": recorder.commands})
        self.assertEqual(replay.hardware_snapshot("rtc"), facts)

    def test_unrecognised_recorded_values_never_reach_evidence(self):
        facts = hwread.collect(clocks("1800000000"), "rtc")
        clock = facts["clocks"][0]
        facts["clocks"] = [None, {}, dict(clock, driver="private"), dict(clock, device="rtc0/private"),
                           dict(clock, reading=["private"]), dict(clock, hctosys="private")]
        self.assertEqual(inventory._clock_evidence(facts, {}), [
            "rtc0 (macsmc-rtc): within 5 minutes of system time, hctosys=unknown"])

    def test_old_recordings_stay_silent(self):
        recorder = RecordingHost(RecordedHost(M1_PRO))
        self.assertEqual(recorder.hardware_snapshot("rtc"), {"observed": False})
        self.assertEqual(recorder.commands, [])
        self.assertFalse(any("hctosys" in s for s in results(run(M1_PRO)[2])["hardware.drivers"]["evidence"]))

    def test_unavailable_sources_and_unrecognised_config_values(self):
        self.assertEqual(inventory._clock_evidence(hwread.collect(FakeSysfs({}, {}), "rtc"), {}), [])
        host = clocks("1800000000", selected="1")
        host.dirs["/sys/class/rtc"] = ["rtc0"]
        facts = hwread.collect(host, "rtc")
        self.assertEqual(inventory._clock_evidence(facts, {}), [
            "rtc0 (macsmc-rtc): within 5 minutes of system time, hctosys=1"])
        config = {"CONFIG_RTC_HCTOSYS": "y", "CONFIG_RTC_HCTOSYS_DEVICE": '"private"',
                  "CONFIG_RTC_SYSTOHC": "y", "CONFIG_RTC_SYSTOHC_DEVICE": '"rtc1"'}
        self.assertEqual(inventory._clock_evidence(facts, config)[-1],
                         "Kernel RTC settings: boot clock=enabled, automatic writeback=rtc1")
