"""Process verified public comparisons independently of the package polling loop."""
import argparse
import fcntl
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import time

import advisor
import watch


def read(path):
    return json.loads(path.read_text())


def escalation(info, selected):
    reasons = []
    if info["control_drift"]:
        reasons.append("startup control mismatch")
    if any(a != b for a, b in info["shadow"].values()):
        reasons.append("saved assertion changed")
    if not info["same_loaders"] or not info["known_loaders"]:
        reasons.append("changed or unknown loaders")
    if info["gate_changed"]:
        reasons.append("display gate changed")
    if info["previous"]["BootPackage"] != info["current"]["BootPackage"]:
        reasons.append("boot package changed")
    if selected is None:
        reasons.append("primary review unavailable")
        return reasons
    missing = uncovered(info, selected)
    if missing:
        reasons.append("unselected changes affecting controllers, firmware or prerequisites")
    return reasons


def uncovered(info, selected):
    # A board selection also covers its compiled prerequisites, but never
    # implies review of a different firmware image or startup projection.
    missing = []
    for cell, (before, after) in info["changes"].items():
        layer, board, field = cell.split("/")
        if cell in selected:
            continue
        if layer == "Projected" and info["changes"].get(f"Raw/{board}/{field}") == [before, after]:
            continue
        loss = before != "absent" and (after in ("disabled", "absent") or
                                        isinstance(before, list) and before != after)
        if layer != "Compiled" or "-" in board or loss:
            missing.append(cell)
    return sorted(missing)


class SetupError(RuntimeError):
    """Local CLI setup needs attention before an attempt can start."""


def cli_command(stage, model, schema, result, prompt):
    if stage == "primary":
        cmd = ["codex", "exec", "--ignore-user-config", "--model", model, "--effort", "high",
               "--sandbox", "read-only", "--ephemeral", "--skip-git-repo-check", "--no-subagents",
               "--no-read-memories", "--web-search", "disabled", "--disable", "shell_tool",
               "--disable", "unified_exec", "--disable", "apps", "--disable", "plugins",
               "--color", "never", "--output-schema", str(schema), "--output-last-message", str(result), "-"]
    else:
        deny = [action + "(*)" for action in ("command", "read_file", "write_file", "read_url",
                                              "execute_url", "mcp")]
        cmd = ["agy", "--no-server", "--model", model, "--effort", "high", "--sandbox",
               "--settings", json.dumps({"permissions": {"deny": deny}}), "--disable-slash-commands",
               "--print-timeout", "660s", "--output-format", "json", "--json-schema", str(schema),
               "--print", prompt]
    return cmd


def preflight(stage, model):
    """Check local CLI capabilities without submitting any evidence."""
    if not re.fullmatch(r"[a-z0-9][a-z0-9.-]{1,79}", model):
        raise SetupError("invalid reviewer identifier")
    cmd = cli_command(stage, model, "schema.json", "result.json", "")
    with tempfile.TemporaryDirectory() as tmp:
        def probe(args):
            try:
                run = subprocess.run(args, cwd=tmp, stdin=subprocess.DEVNULL, capture_output=True,
                                     text=True, timeout=15)
            except (OSError, subprocess.TimeoutExpired) as error:
                raise SetupError("CLI unavailable") from error
            if run.returncode:
                raise SetupError("CLI options or login unavailable")
            return run.stdout + run.stderr

        if stage == "primary":
            probe(cmd[:-1] + ["--help"])
            probe([cmd[0], "login", "status"])
            home = Path(os.environ.get("CODEX_HOME", Path.home() / ".codex"))
            if not os.access(home, os.W_OK):
                raise SetupError("login directory is not writable")
        else:
            help_text = probe([cmd[0], "--help"])
            if any(flag not in help_text.split() for flag in cmd if flag.startswith("--")):
                raise SetupError("CLI options unavailable")


def invoke(stage, model, view, evidence):
    """Run a fixed command in an empty directory. Never execute returned text."""
    prompt = advisor.PROMPT + "\n\n" + evidence
    with tempfile.TemporaryDirectory() as tmp:
        schema = Path(tmp) / "schema.json"
        schema.write_text(json.dumps(advisor.schema(view)))
        result = Path(tmp) / "result.json"
        cmd = cli_command(stage, model, schema, result, prompt)
        run = subprocess.run(cmd, cwd=tmp, input=prompt if stage == "primary" else "",
                             text=True, capture_output=True, timeout=180 if stage == "primary" else 700)
        if run.returncode:
            raise RuntimeError(f"reviewer exited {run.returncode}")
        if stage == "primary":
            header = run.stderr.splitlines()[:20]
            if f"model: {model}" not in header or "reasoning effort: high" not in header:
                raise ValueError("unexpected primary model or effort")
            return read(result)
        response = json.loads(run.stdout)
        if response.get("model", model) != model or response.get("is_error") or response.get("error"):
            raise ValueError("unexpected secondary response")
        data = response["structured_output"]
        return json.loads(data) if isinstance(data, str) else data


def refresh(root, directory, previous):
    # Hold the poller's lock only while publishing a summary. Never overwrite
    # a newer channel pointer if a slow review completed after a promotion.
    with (root / "lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        for channel in watch.CHANNELS:
            marker = root / (channel + ".json")
            if marker.exists():
                last = read(marker)
                observed = root / (channel + "-observed.json")
                latest = read(observed) if observed.exists() else last
                if all(p["current"] == directory.name and p.get("previous") == previous
                       for p in (last, latest)):
                    watch.summary(root, channel, directory, previous)


def process(root, job, config, stage):
    directory = job.parent
    previous = job.stem.removeprefix("queue-")
    state = read(job)
    if state.get(stage) in ("complete", "attempt limit reached"):
        return
    if stage == "deep" and "reasons" not in state:
        return
    info = read(directory / f"comparison-{previous}.json")
    if state.get(stage) == "not needed":
        if not any(a != b for a, b in info["shadow"].values()):
            return
        state["reasons"] = ["saved assertion changed"]
    snap = read(directory / "snapshot.json")
    old = read(root / previous / "snapshot.json")
    if (watch.identity(snap) != directory.name or watch.identity(old) != previous
            or info["changes"] != watch.delta(old, snap)
            or info["current"]["SHA256"] != snap["Channel"]["SHA256"]
            or info["previous"]["SHA256"] != old["Channel"]["SHA256"]):
        raise ValueError("comparison identity mismatch")
    path = directory / f"advice-{stage}-{previous}.json"
    selected = None
    try:
        view, evidence = advisor.prepare(info)
        if not path.exists():
            model = (config / (stage + "-model")).read_text().strip()
            preflight(stage, model)
            ledger = root / ("requests-" + stage)
            ledger.mkdir(exist_ok=True)
            advisor.reserve(ledger, ledger / f"{directory.name}-{previous}", int(time.time()))
            state[stage] = "running"
            watch.save(job, state)
            refresh(root, directory, previous)
            data = invoke(stage, model, view, evidence)
            # Serialize publication with the poller's replay and decision
            # write. The slow CLI invocation stays outside this lock.
            with (root / "lock").open("a") as lock:
                fcntl.flock(lock, fcntl.LOCK_EX)
                advisor.store_review(path, view, snap, data, model + ", high effort")
        result = read(path)
        advisor.validate(result["review"], view)
        selected = advisor.observations(snap, result["review"]["checks"])
        if (selected != result["observations"] or result["source"] != info["current"]["commit"]
                or result["previous"] != info["previous"]["SHA256"]):
            raise ValueError("changed review evidence")
        state[stage] = "complete"
    except SetupError as error:
        state[stage] = "setup required"
        print(directory.name, stage, error, file=sys.stderr)
    except advisor.ReviewDeferred:
        state[stage] = "deferred"
    except advisor.AttemptsExhausted:
        state[stage] = "attempt limit reached"
    except Exception as error:
        # CLI stderr and output may contain arbitrary text. Keep diagnostics
        # local to a small set of known states and never log the command line.
        state[stage] = "failed"
        print(directory.name, stage, state[stage], type(error).__name__, file=sys.stderr)
    if stage == "primary":
        state["reasons"] = escalation(info, selected)
        if state.get("manual"):
            state["reasons"].append("requested by maintainer")
        if state.get("deep") not in ("complete", "attempt limit reached"):
            state["deep"] = "pending" if state["reasons"] else "not needed"
    covered = {}
    for role in ("primary", "deep"):
        if state.get(role) == "complete":
            covered.update(read(directory / f"advice-{role}-{previous}.json")["observations"])
    state["uncovered"] = uncovered(info, covered)
    watch.save(job, state)
    refresh(root, directory, previous)


def run(root, config):
    jobs = sorted(root.glob("*/queue-*.json"), key=lambda p: p.stat().st_mtime)
    failed = False
    for stage in ("primary", "deep"):
        for job in jobs:
            try:
                process(root, job, config, stage)
                if read(job).get(stage) in ("failed", "setup required"):
                    failed = True
            except Exception as error:
                print(job.parent.name, stage, type(error).__name__, file=sys.stderr)
                failed = True
    return int(failed)


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--state", type=Path, required=True)
    parser.add_argument("--config", type=Path, required=True)
    parser.add_argument("--request-deep", choices=watch.CHANNELS)
    args = parser.parse_args()
    with (args.state / "review.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if args.request_deep:
            last = read(args.state / (args.request_deep + ".json"))
            if not last["previous"]:
                sys.exit("Baseline only. No comparison to review.")
            path = args.state / last["current"] / ("queue-" + last["previous"] + ".json")
            state = read(path)
            if state.get("deep") not in ("complete", "attempt limit reached"):
                state.update(manual=True, deep="pending")
                state["reasons"] = ["requested by maintainer"]
                watch.save(path, state)
        else:
            sys.exit(run(args.state, args.config))
