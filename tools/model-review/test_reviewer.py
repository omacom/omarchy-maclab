"""Offline integration checks for subscription routing. No live CLI calls."""
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock, patch

import advisor
import reviewer
import watch
from test_review import package


class RoutingTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.old = package("disabled")
        self.new = package()
        for i, release in enumerate((self.old, self.new)):
            release["Channel"].update(Kernel=str(i), SHA256=str(i), Version=f"7.3.0.aurora{i + 1}-1")
            release["RecipeSHA"] = "recipe"
            folder = self.root / watch.identity(release)
            folder.mkdir()
            watch.save(folder / "snapshot.json", release)
        self.previous = watch.identity(self.old)
        self.directory = self.root / watch.identity(self.new)
        self.job = self.directory / f"queue-{self.previous}.json"
        self.info = watch.detect(self.root, self.old, self.new)
        self.info.update(control_drift={}, gate_changed=False, source_files=[], excerpts={})
        self.info["current"]["commit"] = "fixture"
        self.data = {"checks": ["Raw/j316c/Sleep"], "priorities": []}
        for channel in watch.CHANNELS:
            watch.save(self.root / (channel + ".json"), {"current": self.previous})
        for stage in ("primary", "deep"):
            (self.root / (stage + "-model")).write_text("fixture")
        (self.root / "openrouter.key").write_text("unused")

    def test_replay_uses_release_order_and_keeps_implicit_absence(self):
        key = "Compiled/j316c/SEP"
        self.new["Compiled"]["j316c"]["SEP"] = ["/sep"]
        newer = package()
        newer["Channel"]["Version"] = "7.3.0.aurora10-1"
        newer["Compiled"]["j316c"]["SEP"] = ["/sep"]
        for folder, snap in ((self.directory, self.new), (self.root / self.previous, self.old)):
            watch.save(folder / "snapshot.json", snap)
            watch.save(folder / "advice-test.json",
                       {"loaders": ["a1", "u1"], "observations": advisor.observations(snap, self.data["checks"])})
        self.assertEqual(advisor.replay(self.root, self.old, exclude=self.root / self.previous), {})
        drift = advisor.replay(self.root, newer, exclude=self.root / "later")
        self.assertEqual(drift[key], ["absent", ["/sep"]])
        self.assertEqual(drift["Raw/j316c/Sleep"], ["disabled", "listed"])

    @patch("watch.CHANNELS", ("edge",))
    @patch("builtins.print")
    @patch("watch.snapshot")
    @patch("watch.compare")
    def test_source_retry_survives_new_release(self, compare, snapshot, log):
        snapshot.return_value = (self.directory, self.new)
        compare.side_effect = ValueError("missing recipe")
        self.assertEqual(watch.run(self.root, None, None, self.root), 1)
        marker = self.root / "edge.json"
        self.assertEqual(reviewer.read(marker)["current"], self.previous)
        later = dict(self.new, Channel=dict(self.new["Channel"], Version="7.3.0.aurora3-1", SHA256="3"))
        folder = self.root / watch.identity(later)
        folder.mkdir()
        watch.save(folder / "snapshot.json", later)
        snapshot.return_value = (folder, later)
        compare.side_effect = lambda root, workspace, before, after: dict(
            watch.detect(root, before, after), gate_changed=False, source_files=[], excerpts={},
            current=dict(after["Channel"], commit="fixture"))
        self.assertEqual(watch.run(self.root, None, None, self.root), 0)
        self.assertTrue(self.job.exists())
        self.assertTrue((folder / f"queue-{self.directory.name}.json").exists())
        self.assertEqual(reviewer.read(marker)["current"], folder.name)
        self.assertEqual(reviewer.read(marker)["previous"], self.directory.name)

    def test_late_review_updates_archived_decision(self):
        self.poll()
        cell = "Raw/j316c/Sleep"
        decision = self.directory / f"decision-{self.previous}.json"
        watch.save(self.root / self.previous / "advice-late.json",
                   {"loaders": ["a1", "u1"], "observations": advisor.observations(self.old, [cell])})
        with patch("watch.compare") as source:
            self.assertEqual(watch.refresh_archives(self.root, None, set()), [])
            source.assert_not_called()
        self.assertEqual(reviewer.read(decision)["shadow_drift"], [cell])

    def poll(self):
        with patch("watch.snapshot", return_value=(self.directory, self.new)), \
                patch("watch.compare", return_value=self.info), patch("watch.advise") as direct, \
                patch("builtins.print"):
            self.assertEqual(watch.run(self.root, None, None, self.root, queue_reviews=True), 0)
            direct.assert_not_called()
        self.assertTrue(self.job.exists())

    @patch("reviewer.preflight", new=lambda *args: None)
    @patch("reviewer.invoke")
    def test_one_primary_for_matching_channel_pairs(self, invoke):
        self.poll()
        invoke.return_value = self.data
        for _ in range(2):
            self.assertEqual(reviewer.run(self.root, self.root), 0)
            self.poll()
        self.assertEqual([a.args[0] for a in invoke.call_args_list], ["primary"])
        self.assertEqual(reviewer.read(self.job)["deep"], "not needed")
        for channel in watch.CHANNELS:
            self.assertIn("Primary review  complete", (self.root / (channel + ".txt")).read_text())
        self.assertIn("Compiled/j316c/apple,sleep-ssps", advisor.replay(self.root, self.new))

    @patch("reviewer.preflight", new=lambda *args: None)
    @patch("reviewer.invoke")
    def test_late_assertion_on_cached_pair_triggers_only_deep(self, invoke):
        self.poll()
        invoke.return_value = self.data
        self.assertEqual(reviewer.run(self.root, self.root), 0)
        self.assertEqual(reviewer.read(self.job)["deep"], "not needed")
        cell = "Raw/j316c/Sleep"
        watch.save(self.root / self.previous / "advice-earlier.json",
                   {"loaders": ["a1", "u1"], "observations": advisor.observations(self.old, [cell])})
        for _ in range(2):
            self.poll()
            self.assertEqual(reviewer.run(self.root, self.root), 0)
        self.assertEqual([a.args[0] for a in invoke.call_args_list], ["primary", "deep"])
        self.assertEqual(reviewer.read(self.job)["reasons"], ["saved assertion changed"])
        self.assertIn(cell, reviewer.read(self.directory / f"decision-{self.previous}.json")["shadow_drift"])

    @patch("reviewer.preflight", new=lambda *args: None)
    @patch("reviewer.invoke")
    def test_recover_completed_primary_after_interruption(self, invoke):
        self.poll()
        advisor.store_review(self.directory / f"advice-primary-{self.previous}.json",
                             self.info, self.new, self.data, "fixture")
        watch.save(self.job, {"primary": "running", "deep": "waiting for primary"})
        self.assertEqual(reviewer.run(self.root, self.root), 0)
        self.assertEqual(reviewer.read(self.job)["primary"], "complete")
        invoke.assert_not_called()

    @patch("reviewer.preflight", new=lambda *args: None)
    @patch("reviewer.invoke")
    def test_release_with_no_controller_delta_still_gets_primary(self, invoke):
        self.old["Raw"][0]["Sleep"] = "listed"
        watch.save(self.root / self.previous / "snapshot.json", self.old)
        self.info["changes"] = {}
        self.poll()
        invoke.return_value = {"checks": [], "priorities": []}
        self.assertEqual(reviewer.run(self.root, self.root), 0)
        invoke.assert_called_once()

    @patch("reviewer.preflight", new=lambda *args: None)
    @patch("reviewer.invoke")
    def test_escalation_replay_and_late_result(self, invoke):
        self.poll()
        (self.root / "edge.txt").write_text("newer report")
        watch.save(self.root / "edge.json", {"current": "other", "previous": None})
        invoke.side_effect = [{"checks": [], "priorities": []}, self.data]
        self.assertEqual(reviewer.run(self.root, self.root), 0)
        self.assertEqual(reviewer.run(self.root, self.root), 0)
        self.assertEqual([a.args[0] for a in invoke.call_args_list], ["primary", "deep"])
        state = reviewer.read(self.job)
        self.assertEqual(state["deep"], "complete")
        self.assertEqual(state["uncovered"], [])
        self.assertIn("Raw/j316c/Sleep", advisor.replay(self.root, self.new))
        self.assertEqual((self.root / "edge.txt").read_text(), "newer report")

    @patch("reviewer.preflight", new=lambda *args: None)
    @patch("reviewer.invoke")
    def test_invalid_primary_never_writes_or_changes_decision(self, invoke):
        self.poll()
        decision = self.directory / f"decision-{self.previous}.json"
        before = decision.read_bytes()
        invoke.side_effect = [{"priorities": [], "checks": ["Raw/j999/GPU"]}, self.data]
        with patch("sys.stderr"):
            self.assertEqual(reviewer.run(self.root, self.root), 1)
            reviewer.run(self.root, self.root)
        self.assertEqual(invoke.call_count, 2)
        self.assertFalse(list(self.directory.glob("advice-primary-*")))
        self.assertEqual(reviewer.read(self.job)["deep"], "complete")
        self.assertEqual(before, decision.read_bytes())

    def test_risk_signals_and_variant_handling(self):
        selected = advisor.observations(self.new, self.data["checks"])
        self.assertFalse(reviewer.escalation(self.info, selected))
        for flag in ({"same_loaders": False}, {"known_loaders": False}, {"gate_changed": True},
                     {"control_drift": {"control": ["expected", "missing"]}},
                     {"shadow": {"check": ["listed", "disabled"]}},
                     {"changes": {"Compiled/j316c-fw27/GPU": ["absent", ["listed"]]}},
                     {"changes": {"Projected/j615/GPU": ["startup-25g83", "startup"]}},
                     {"changes": {"Compiled/j314s/apple,sleep-ssps": [["/a"], "absent"]}}):
            self.assertTrue(reviewer.escalation(dict(self.info, **flag), selected), flag)

    @patch("watch.compare", side_effect=ValueError("missing recipe"))
    def test_source_failure_retains_detection_and_stops_review(self, compare):
        with patch("watch.snapshot", return_value=(self.directory, self.new)), patch("sys.stderr"):
            self.assertEqual(watch.run(self.root, None, None, self.root, queue_reviews=True), 1)
        self.assertIn("Raw/j316c/Sleep", (self.root / "edge.txt").read_text())
        self.assertFalse(self.job.exists())

    @patch("reviewer.invoke")
    @patch("reviewer.subprocess.run")
    def test_incompatible_cli_does_not_exhaust_attempts(self, run, invoke):
        self.poll()
        run.return_value = Mock(returncode=2, stderr="unexpected argument --effort")
        with patch("sys.stderr"):
            for _ in range(3):
                reviewer.process(self.root, self.job, self.root, "primary")
        self.assertEqual(reviewer.read(self.job)["primary"], "setup required")
        self.assertFalse((self.root / "requests-primary").exists())
        invoke.assert_not_called()
        for call in run.call_args_list:
            self.assertIn("--effort", call.args[0])
            self.assertEqual(call.args[0][-1], "--help")
        run.return_value = Mock(returncode=0, stdout="", stderr="")
        invoke.return_value = self.data
        with patch("reviewer.os.access", return_value=True):
            reviewer.process(self.root, self.job, self.root, "primary")
        self.assertEqual(reviewer.read(self.job)["primary"], "complete")
        self.assertEqual(len(reviewer.read(self.root / "requests-primary/requests.json")), 1)
        invoke.assert_called_once()

    @patch("reviewer.subprocess.run")
    def test_preflight_rejects_unavailable_login_and_missing_flags(self, run):
        ok = Mock(returncode=0, stdout="", stderr="")
        run.side_effect = [ok, Mock(returncode=1), ok, ok, ok]
        with self.assertRaises(reviewer.SetupError):
            reviewer.preflight("primary", "fixture")
        with patch("reviewer.os.access", return_value=False), self.assertRaises(reviewer.SetupError):
            reviewer.preflight("primary", "fixture")
        with self.assertRaises(reviewer.SetupError):
            reviewer.preflight("deep", "fixture")

    @patch("reviewer.subprocess.run")
    def test_cli_boundaries_and_high_effort(self, run):
        def fake(cmd, **kwargs):
            self.assertEqual(cmd[cmd.index("--effort")+1], "high")
            if cmd[0] == "codex":
                self.assertIn("read-only", cmd)
                self.assertIn("--no-subagents", cmd)
                self.assertIn("shell_tool", cmd)
                Path(cmd[cmd.index("--output-last-message")+1]).write_text(json.dumps(self.data))
                return Mock(returncode=0, stderr="model: fixture\nreasoning effort: high\n")
            self.assertEqual(cmd[0], "agy")
            self.assertIn("--sandbox", cmd)
            self.assertIn("command(*)", cmd[cmd.index("--settings")+1])
            return Mock(returncode=0, stdout=json.dumps({"structured_output": self.data}))
        run.side_effect = fake
        for stage in ("primary", "deep"):
            self.assertEqual(reviewer.invoke(stage, "fixture", self.info, "{}"), self.data)
