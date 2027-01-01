"""Exercise publication lookup against local Git repositories only."""
from contextlib import ExitStack
import hashlib
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import watch


def publish(repo, path, text):
    file = repo / path
    file.parent.mkdir(parents=True, exist_ok=True)
    file.write_text(text)
    watch.git(repo, "add", path)
    watch.git(repo, "-c", "user.name=Fixture", "-c", "user.email=test@example.invalid",
              "commit", "-q", "--no-gpg-sign", "-m", "fixture")
    return watch.git(repo, "rev-parse", "HEAD")


class PublicationTest(unittest.TestCase):
    def test_stale_checkout_and_relative_state(self):
        with tempfile.TemporaryDirectory() as tmp, ExitStack() as cleanup:
            cleanup.callback(os.chdir, Path.cwd())
            os.chdir(tmp)
            workspace = Path.cwd()
            kernel = workspace / "linux-aurora"
            packages = workspace / "omarchy-pkgs"
            remote = workspace / "public"
            for repo in (remote, kernel):
                watch.git(workspace, "init", "-q", "-b", "master", str(repo))
            pin = publish(kernel, watch.GATE, "gate")
            old = publish(remote, watch.RECIPE, "old")
            watch.git(workspace, "clone", "-q", str(remote), str(packages))
            recipe = f"_commit={pin}\nhttps://github.com/omacom/linux-aurora.git#commit=${{_commit}}\n"
            stable = publish(remote, watch.RECIPE, recipe)
            for i in range(12):
                publish(remote, watch.RECIPE, f"edge {i}")
            state = Path("review-state")
            state.mkdir()
            info = {"RecipeSHA": hashlib.sha256(recipe.encode()).hexdigest()}
            with patch("watch.PACKAGES_URL", str(remote)):
                result = watch.source(state, workspace, info)
            self.assertEqual(result["recipe"], stable)
            self.assertEqual(result["commit"], pin)
            self.assertEqual(watch.git(packages, "rev-parse", "origin/master"), old)
            self.assertEqual(watch.git(packages, "rev-parse", "HEAD"), old)
            self.assertEqual(watch.git(state / "source.git", "rev-parse", pin + ":" + watch.GATE),
                             result["display_gate"])
            self.assertEqual(watch.source(state, workspace, info), result)
