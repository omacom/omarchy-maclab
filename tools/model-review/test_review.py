import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock, patch

import advisor
import watch


def package(status="listed"):
    trees = [{"Board": "j316c", "SoC": "t6001", "Sleep": status}]
    return {"Channel": {"Version": "7.3.0.aurora1-1", "Kernel": "fixture", "SHA256": "k", "Aura": "a", "UBoot": "u",
                        "BootPackage": "b", "StartupRules": True}, "AuraSHA": "a1",
            "UBootSHA": "u1", "KnownLoaders": True, "Raw": trees, "Projected": trees,
            "Compiled": {"j316c": {"SoC": ["t6001"], "apple,sleep-ssps": ["/port1", "/port2"],
                                    "apple,sleep-tested": ["/sleep"], "apple,sleep-default-s2idle": ["/sleep"]}}}


class ReviewTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.directory = self.root / "release"
        self.directory.mkdir()
        self.info = {"changes": watch.delta(package("disabled"), package()), "excerpts": {},
                     "current": {"commit": "next"}, "previous": {"SHA256": "old"}}
        self.info.update(shadow={}, compiled=package()["Compiled"])
        self.data = {"priorities": ["Raw/j316c/Sleep"], "checks": ["Raw/j316c/Sleep"]}
        self.path = self.directory / "advice-baseline.json"

    def test_new_loader_hash_blocks_projection_and_invalidates_cache(self):
        old, new = package(), package("disabled")
        new.update(KnownLoaders=False, AuraSHA="a2", Projected=None)
        self.assertNotEqual(watch.identity(old), watch.identity(new))
        self.assertEqual(watch.delta(old, new), {"Raw/j316c/Sleep": ["listed", "disabled"]})
        with self.assertRaises(ValueError):
            watch.rows(new["Raw"] * 2)

    def test_advice_is_data_only_and_must_cite_real_observations(self):
        self.assertEqual(advisor.validate(self.data, self.info), self.data)
        for bad in ({"summary": "No port sleep flags."}, {"checks": [{"cell": "Raw/j316c/Sleep"}]},
                    {"priorities": ["Raw/j999/Sleep"]}, {"checks": ["Raw/j316c/Sleep"] * 2},
                    {"checks": ["Source/board.dts"]}, {"checks": ["works"]}):
            with self.assertRaises(ValueError):
                advisor.validate({**self.data, **bad}, self.info)
        self.info["excerpts"] = {"board.dts": "example"}
        advisor.validate({**self.data, "priorities": ["Source/board.dts"]}, self.info)
        with self.assertRaises(ValueError):
            advisor.store_review(self.path, self.info, package("disabled"), self.data, "fixture")

    def test_property_loss_moves_and_arguments_even_when_status_matches(self):
        original = package()
        facts = original["Compiled"]["j316c"]
        facts["apple,sleep-power-args"] = ["/dcp=01"]
        advisor.store_review(self.path, self.info, original, self.data, "fixture")
        changed = package()
        props = changed["Compiled"]["j316c"]
        del props["apple,sleep-tested"], props["apple,sleep-default-s2idle"]
        props["apple,sleep-ssps"][0] = "/other"
        props["apple,sleep-power-args"] = ["/dcp=02"]
        props["SEP"] = ["/sep [disabled]"]
        drift = {k for k, (a, b) in advisor.replay(self.root, changed).items() if a != b}
        self.assertEqual(drift, set(watch.delta(original, changed)))
        self.assertEqual(len(drift), 5)
        self.assertNotIn("Raw/j316c/Sleep", drift)
        self.assertEqual(advisor.replay(self.root, changed, exclude=self.directory), {})

    def test_variant_only_change_and_legacy_migration(self):
        old, new = package(), package()
        old["Compiled"]["j493-fw27"] = {"SoC": ["t8112"]}
        new["Compiled"]["j493-fw27"] = {"SoC": ["t8112"], "apple,sleep-tested": ["/sleep"]}
        self.assertEqual(watch.delta(old, new), {"Compiled/j493-fw27/apple,sleep-tested": ["absent", ["/sleep"]]})
        self.assertIsNone(watch.candidates({}, old, new))
        with self.assertRaises(ValueError):
            watch.delta(dict(old, Compiled=None), new)
        watch.save(self.directory / "advice.json",
                   {"previous": "old", "source": "next", "loaders": ["a1", "u1"],
                    "review": {"summary": "Unsupported claim"}, "observations": {"Raw/j316c/Sleep": "listed"}})
        self.assertFalse(advisor.migrate(self.directory, self.path, dict(self.info, previous={"SHA256": "other"}), new))
        self.assertTrue(advisor.migrate(self.directory, self.path, self.info, new))
        self.assertNotIn("Unsupported claim", self.path.read_text())
        self.assertIn("Compiled/j316c/apple,sleep-ssps", json.loads(self.path.read_text())["observations"])

    def test_only_unchanged_startup_inputs_get_a_candidate(self):
        old, new = package("disabled"), package()
        new["Channel"]["StartupRules"] = False
        info = {"current": {**new["Channel"], "AuraSHA": "a1", "UBootSHA": "u1"},
                "gate_changed": False, "source_files": [], "same_loaders": True, "shadow": {}, "control_drift": {}}
        self.assertEqual(watch.candidates(info, old, new)["SHA256"], "k")
        for override in ({"source_files": ["drivers/gpu/drm/apple/dcp.c"]}, {"gate_changed": True}, {"same_loaders": False},
                         {"shadow": {"Raw/j316c/Sleep": ["disabled", "listed"]}}):
            self.assertIsNone(watch.candidates({**info, **override}, old, new))
        new["Projected"][0]["GPU"] = "startup"
        self.assertIsNone(watch.candidates(info, old, new))

    def test_firmware_and_panel_controls_detect_loss_of_conditions(self):
        new = package()
        new["Projected"] = [{"Board": board, "GPU": "startup", "Display": "startup",
                             "DisplayEndpoint": "panel"} for board in ("j613", "j615", "j716c")]
        new["Projected"][2]["DisplayEndpoint"] = "external"
        self.assertEqual(set(watch.controls(new)), {"Projected/j615/GPU", "Projected/j615/Display",
                                                    "Projected/j716c/DisplayEndpoint"})

    @patch("watch.urllib.request.build_opener")
    def test_public_downloads_are_scoped_and_refuse_redirects(self, opener):
        with self.assertRaises(ValueError):
            watch.get("https://pkgs.omarchy.org.invalid/edge/aarch64/omarchy.db", 7)
        opener.assert_not_called()
        stream = opener.return_value.open.return_value.__enter__.return_value
        stream.read.return_value = b"database"
        with self.assertRaisesRegex(ValueError, "too large"):
            watch.get("https://pkgs.omarchy.org/edge/aarch64/omarchy.db", 7)
        opener.assert_called_once_with(advisor.NoRedirect)

    def test_private_key(self):
        key = self.root / "openrouter.key"
        key.write_text("example-for-fixtures")
        key.chmod(0o644)
        with self.assertRaises(ValueError):
            advisor.read_key(self.root)
        key.chmod(0o600)
        self.assertEqual(advisor.read_key(self.root), "example-for-fixtures")

    @patch("advisor.urllib.request.build_opener")
    def test_structured_response_and_shadow_check(self, opener):
        response = Mock()
        response.read.return_value = json.dumps({"choices": [{"finish_reason": "stop", "message": {
            "content": json.dumps(self.data)}}]}).encode()
        opener.return_value.open.return_value.__enter__.return_value = response
        (self.root / "model").write_text("x-ai/fixture")
        (self.root / "openrouter.key").write_text("fixture-only-secret")
        (self.root / "openrouter.key").chmod(0o600)
        advisor.advise(self.root, self.directory, self.path, self.info, package(), self.root)
        request = opener.return_value.open.call_args.args[0]
        self.assertEqual(request.full_url, "https://openrouter.ai/api/v1/chat/completions")
        self.assertNotIn(b"fixture-only-secret", request.data)
        self.assertTrue(json.loads(request.data)["response_format"]["json_schema"]["strict"])
        self.assertNotIn("fixture-only-secret", self.path.read_text())
        self.assertIn(b"apple,sleep-ssps", request.data)
        self.assertEqual(advisor.replay(self.root, package("disabled"))["Raw/j316c/Sleep"], ["listed", "disabled"])
        self.assertEqual(advisor.replay(self.root, dict(package(), UBootSHA="new")), {})

    def test_changed_variant_check_is_isolated_and_detects_removed_tree(self):
        snap = package()
        key = "Compiled/j493-fw27/apple,sleep-tested"
        snap["Compiled"]["j493-fw27"] = {"SoC": ["t8112"], "apple,sleep-tested": ["/sleep"]}
        info = dict(self.info, changes={key: ["absent", ["/sleep"]]})
        advisor.store_review(self.path, info, snap, {"priorities": [key], "checks": [key]}, "fixture")
        snap["Compiled"]["j493"] = snap["Compiled"].pop("j493-fw27")
        self.assertEqual(advisor.replay(self.root, snap)[key], [["/sleep"], "absent"])

    def test_source_only_review_can_prioritize_but_cannot_create_a_check(self):
        info = dict(self.info, changes={}, excerpts={"driver.c": "partial diff"})
        source = "Source/driver.c"
        review = {"priorities": [source], "checks": []}
        advisor.store_review(self.path, info, package(), review, "fixture")
        self.assertEqual(advisor.replay(self.root, package()), {})
        self.assertEqual(advisor.schema(info)["properties"]["checks"]["maxItems"], 0)
        with self.assertRaises(ValueError):
            advisor.validate(dict(review, checks=[source]), info)

    def test_wide_review_preserves_facts_and_citable_excerpts(self):
        paths = [f"arch/arm64/boot/dts/apple/board-{i}.dts" for i in range(1004)]
        changes = {f"Compiled/j{i}/apple,sleep-ssps": ["absent", ["/soc/usb-pd@38"]]
                   for i in range(321)}
        info = dict(self.info, source_files=paths, changes=changes,
                    compiled={f"j{i}": {"apple,sleep-ssps": ["/soc/usb-pd@38"]} for i in range(321)},
                    excerpts={k: "x" * 1500 for k in paths[:16]})
        original = json.dumps(info, separators=(",", ":"))
        self.assertGreater(len(original), advisor.MAX_EVIDENCE)
        view, text = advisor.prepare(info)
        self.assertLessEqual(len(text), advisor.MAX_EVIDENCE)
        self.assertEqual(json.loads(text), view)
        self.assertEqual(view["source_file_count"], len(paths))
        self.assertNotIn("source_files", view)
        for field in ("compiled", "changes", "excerpts"):
            self.assertEqual(view[field], info[field])
        self.assertEqual(original, json.dumps(info, separators=(",", ":")))

    def test_saved_excerpt_order_survives_compaction(self):
        path = self.root / "comparison.json"
        watch.save(path, dict(self.info, excerpts={watch.GATE: "x" * 50000, "a.dts": "y" * 50000}))
        view, _ = advisor.prepare(json.loads(path.read_text()))
        self.assertEqual(list(view["excerpts"]), [watch.GATE])

    def test_compaction_preserves_drift_and_restricts_source_citations(self):
        key = "Compiled/j316c/apple,sleep-ssps"
        value = ["/port" * 9000]
        info = dict(self.info, changes={key: ["absent", value]},
                    compiled={"j316c": {"apple,sleep-ssps": value, "SEP": ["/sep"]}},
                    shadow={"match": [1, 1], "drift": [1, 2]},
                    excerpts={"a": "x" * 30000, "b": "y" * 30000})
        view, text = advisor.prepare(info)
        self.assertLessEqual(len(text), advisor.MAX_EVIDENCE)
        self.assertEqual(view["changes"], info["changes"])
        self.assertEqual(view["shadow"], {"drift": [1, 2]})
        self.assertEqual(view["compiled"], {"j316c": {"SEP": ["/sep"]}})
        self.assertEqual(list(view["excerpts"]), ["a"])
        self.assertEqual(view["excerpt_count"], 2)
        with self.assertRaises(ValueError):
            advisor.validate({"priorities": ["Source/b"], "checks": []}, view)

    @patch("advisor.reserve")
    @patch("advisor.read_key")
    def test_indivisible_change_over_budget_stops_before_billing(self, key, reserve):
        (self.root / "model").write_text("x-ai/fixture")
        info = dict(self.info, changes={"Compiled/j316c/SEP": ["absent", ["x" * 91000]]})
        with self.assertRaisesRegex(ValueError, "changed evidence"):
            advisor.advise(self.root, self.directory, self.path, info, package(), self.root)
        key.assert_not_called()
        reserve.assert_not_called()

    def test_limits_apply_before_billing(self):
        advisor.reserve(self.root, self.directory, 0)
        with self.assertRaises(RuntimeError):
            advisor.reserve(self.root, self.directory, 150)
        advisor.reserve(self.root, self.directory, 300, manual=True)
        with self.assertRaises(RuntimeError):
            advisor.reserve(self.root, self.directory, 7200, manual=True)
        with self.assertRaises(RuntimeError):
            advisor.reserve(self.root, self.directory, 90000)
        advisor.reserve(self.root, self.root / "later", 90000)

    @patch("watch.summary")
    @patch("watch.candidates", return_value=None)
    @patch("watch.compare")
    @patch("watch.snapshot")
    @patch("watch.advise")
    def test_same_build_served_twice_only_needs_one_review(self, advise, snapshot, compare, candidates, summary):
        self.info.update(shadow={}, control_drift={}, exact_profile=True)
        current = dict(package(), RecipeSHA="recipe")
        self.directory = self.root / watch.identity(current)
        self.directory.mkdir()
        (self.root / "openrouter.key").touch()
        old = self.root / "baseline"
        old.mkdir()
        watch.save(old / "snapshot.json", dict(package("disabled"), RecipeSHA="recipe"))
        for channel in watch.CHANNELS:
            watch.save(self.root / (channel + ".json"), {"current": old.name})
        snapshot.return_value = (self.directory, current)
        compare.return_value = self.info
        advise.side_effect = lambda *a: watch.save(a[2], {})
        with patch("builtins.print"):
            for _ in range(2):
                self.assertEqual(watch.run(self.root, None, None, self.root), 0)
        advise.assert_called_once()
        compare.assert_called_once()


if __name__ == "__main__":
    unittest.main()
