"""Unit tests for the read-only network.awdl check."""

from __future__ import annotations

import json
import os
import unittest

from omarchy_m_test import catalogue, hardware
from omarchy_m_test.host import CommandResult

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


class _FakeHost:
    def __init__(self, files: dict[str, str], dirs: dict[str, list[str]], probe: CommandResult | Exception):
        self._files = files
        self._dirs = dirs
        self._probe = probe

    def read_file(self, path: str) -> bytes:
        if path not in self._files:
            raise FileNotFoundError(path)
        return self._files[path].encode("utf-8")

    def list_dir(self, path: str) -> list[str]:
        if path not in self._dirs:
            raise FileNotFoundError(path)
        return list(self._dirs[path])

    def run(self, argv: list[str], **kwargs) -> CommandResult:
        if isinstance(self._probe, Exception):
            raise self._probe
        return self._probe


class AwdlCheckTests(unittest.TestCase):
    def test_skips_without_broadcom_wifi(self) -> None:
        host = _FakeHost({}, {"/sys/bus/pci/devices": []}, FileNotFoundError())
        res = hardware.awdl(host)
        self.assertEqual(res["id"], "network.awdl")
        self.assertEqual(res["status"], "skip")

    def test_fails_when_brcmfmac_has_no_awdl_param(self) -> None:
        host = _FakeHost({}, {"/sys/module/brcmfmac": ["parameters"]}, FileNotFoundError())
        res = hardware.awdl(host)
        self.assertEqual(res["status"], "fail")

    def test_fails_when_awdl_param_is_zero(self) -> None:
        host = _FakeHost(
            {"/sys/module/brcmfmac/parameters/awdl": "0\n"},
            {"/sys/module/brcmfmac": ["parameters"]},
            FileNotFoundError(),
        )
        res = hardware.awdl(host)
        self.assertEqual(res["status"], "fail")

    def test_skips_when_probe_helper_missing(self) -> None:
        host = _FakeHost(
            {"/sys/module/brcmfmac/parameters/awdl": "1\n"},
            {"/sys/module/brcmfmac": ["parameters"]},
            FileNotFoundError("/usr/lib/omdrop/radio/probe"),
        )
        res = hardware.awdl(host)
        self.assertEqual(res["status"], "skip")

    def test_fails_when_probe_reports_missing_items(self) -> None:
        payload = json.dumps({"backend": "awdl", "version": "0.11.0", "module": "kernel", "hardware": True, "missing": [{"say": "iw missing"}]})
        host = _FakeHost(
            {"/sys/module/brcmfmac/parameters/awdl": "1\n"},
            {"/sys/module/brcmfmac": ["parameters"]},
            CommandResult(0, payload, ""),
        )
        res = hardware.awdl(host)
        self.assertEqual(res["status"], "fail")
        self.assertTrue(any("iw missing" in line for line in res["evidence"]))

    def test_passes_with_enabled_param_and_clean_probe(self) -> None:
        payload = json.dumps({"backend": "awdl", "version": "0.11.0", "module": "kernel", "hardware": True, "missing": []})
        host = _FakeHost(
            {"/sys/module/brcmfmac/parameters/awdl": "1\n"},
            {"/sys/module/brcmfmac": ["parameters"]},
            CommandResult(0, payload, ""),
        )
        res = hardware.awdl(host)
        self.assertEqual(res["status"], "pass")
        self.assertTrue(any("brcmfmac awdl=1" in line for line in res["evidence"]))

    def test_fails_when_probe_returns_non_object_json(self) -> None:
        for payload in ("[]", '"ok"', "123", "null"):
            with self.subTest(payload=payload):
                host = _FakeHost(
                    {"/sys/module/brcmfmac/parameters/awdl": "1\n"},
                    {"/sys/module/brcmfmac": ["parameters"]},
                    CommandResult(0, payload, ""),
                )
                res = hardware.awdl(host)
                self.assertEqual(res["status"], "fail")
                self.assertTrue(any("expected JSON object" in line for line in res["evidence"]))

    def test_fails_when_probe_missing_field_is_absent_or_not_list(self) -> None:
        cases = [
            {"backend": "awdl", "hardware": True},
            {"backend": "awdl", "hardware": True, "missing": None},
            {"backend": "awdl", "hardware": True, "missing": False},
            {"backend": "awdl", "hardware": True, "missing": {}},
        ]
        for body in cases:
            with self.subTest(body=body):
                host = _FakeHost(
                    {"/sys/module/brcmfmac/parameters/awdl": "1\n"},
                    {"/sys/module/brcmfmac": ["parameters"]},
                    CommandResult(0, json.dumps(body), ""),
                )
                res = hardware.awdl(host)
                self.assertEqual(res["status"], "fail")
                self.assertTrue(any("expected list" in line for line in res["evidence"]))

    def test_catalogue_classifies_awdl_failures_on_known_chips(self) -> None:
        with open(os.path.join(REPO, "catalogue", "catalogue.json"), encoding="utf-8") as f:
            cat = catalogue.parse(f.read())
        m1_fail = cat.classify({"id": "network.awdl", "status": "fail"}, "t6000", "j314s")
        m2_fail = cat.classify({"id": "network.awdl", "status": "fail"}, "t6021", "j416c")
        m5_fail = cat.classify({"id": "network.awdl", "status": "fail"}, "t8142", "j704")
        self.assertEqual(m1_fail["outcome"], "not-in-aurora")
        self.assertEqual(m2_fail["outcome"], "not-in-aurora")
        self.assertEqual(m5_fail["outcome"], "not-in-asahi")


if __name__ == "__main__":
    unittest.main()
