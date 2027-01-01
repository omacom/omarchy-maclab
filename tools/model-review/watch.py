"""Compare public ARM packages without reading the Lab, running package code or publishing."""
import argparse
from datetime import datetime, timezone
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time
import urllib.request

from advisor import NoRedirect, advise, migrate, replay, validate

CHANNELS = ("edge", "stable", "rc")
FIELDS = ("GPU", "Display", "DisplayEndpoint", "WiFi", "Sleep")
RECIPE = "pkgbuilds/linux-aurora/PKGBUILD"
PACKAGES_URL = "https://github.com/omacom/omarchy-pkgs.git"
GATE = "drivers/soc/apple/display-gate.c"
SOURCE_PATHS = (GATE, "arch/arm64/boot/dts/apple", "drivers/gpu/drm/apple",
                "drivers/gpu/drm/asahi", "drivers/soc/apple/sleep.c",
                "drivers/net/wireless/broadcom/brcm80211")


def save(path, data):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, indent=2) + "\n")
    tmp.replace(path)


def get(url, limit):
    if not url.startswith("https://pkgs.omarchy.org/"):
        raise ValueError("unexpected public evidence URL")
    with urllib.request.build_opener(NoRedirect).open(url, timeout=60) as response:
        data = response.read(limit + 1)
    if len(data) > limit:
        raise ValueError("download too large")
    return data


def command(*args):
    return subprocess.check_output(args, timeout=120, stdin=subprocess.DEVNULL)


def inspect(binary, db, *archive):
    return json.loads(command(binary, db, *archive))


def identity(info):
    c = info["Channel"]
    fields = [c[k] for k in ("Version", "SHA256", "Aura", "UBoot", "BootPackage")]
    return hashlib.sha256(json.dumps(fields + [info["AuraSHA"], info["UBootSHA"]]).encode()).hexdigest()


def snapshot(root, binary, channel):
    base = f"https://pkgs.omarchy.org/{channel}/aarch64/"
    db = root / (channel + ".db")
    db.write_bytes(get(base + "omarchy.db", 4 << 20))
    info = inspect(binary, db)
    directory = root / identity(info)
    directory.mkdir(exist_ok=True)
    path = directory / "snapshot.json"
    if path.exists():
        saved = json.loads(path.read_text())
        if (saved.get("Compiled") and identity(saved) == directory.name
                and saved["Channel"]["StartupRules"] == info["Channel"]["StartupRules"]
                and saved["KnownLoaders"] == info["KnownLoaders"]):
            return directory, saved
    name = "linux-aurora-" + info["Channel"]["Version"] + "-aarch64.pkg.tar.zst"
    archive = root / "candidate.zst"
    try:
        archive.write_bytes(get(base + name, 128 << 20))
        saved = inspect(binary, db, archive)
    finally:
        archive.unlink(missing_ok=True)
    save(path, saved)
    return directory, saved


def git(repo, *args):
    return command("git", "-C", repo, *args).decode("utf-8", "replace").strip()


def object_store(root, name, checkout):
    # Absolute paths work even when git changes into a relative state directory.
    repo = root.resolve() / name
    if not repo.exists():
        git(root, "init", "-q", "--bare", str(repo))
    objects = git(checkout, "rev-parse", "--path-format=absolute", "--git-path", "objects")
    (repo / "objects/info/alternates").write_text(objects + "\n")
    return repo


def find_recipe(root, packages, recipe_hash):
    # Promotions can lag arbitrarily far behind Edge. On a miss, fetch
    # master into a private ref without updating the developer's checkout.
    for local in (True, False):
        if local:
            repo, ref = packages, "origin/master"
        else:
            repo = object_store(root, "packages.git", packages)
            ref = "refs/reviews/master"
            git(repo, "fetch", "--no-tags", PACKAGES_URL, "+refs/heads/master:" + ref)
        revs = git(repo, "log", "--format=%H", "--no-renames", "--diff-filter=AMT", ref, "--", RECIPE)
        for rev in revs.splitlines():
            recipe = command("git", "-C", repo, "show", f"{rev}:{RECIPE}")
            if hashlib.sha256(recipe).hexdigest() == recipe_hash:
                return rev, recipe
    raise ValueError("no published PKGBUILD matches the archive")


def source(root, workspace, info):
    recipe_hash = info["RecipeSHA"]
    record = root / (recipe_hash + ".json")
    if record.exists():
        return json.loads(record.read_text())
    rev, recipe = find_recipe(root, workspace / "omarchy-pkgs", recipe_hash)
    pins = re.findall(rb"^_commit=([a-f0-9]{40})$", recipe, re.M)
    if len(pins) != 1 or b"github.com/omacom/linux-aurora.git#commit=${_commit}" not in recipe:
        raise ValueError("kernel source pin needs manual inspection")
    pin = pins[0].decode()
    repo = object_store(root, "source.git", workspace / "linux-aurora")
    if subprocess.run(["git", "-C", repo, "cat-file", "-e", pin + "^{commit}"], stderr=subprocess.DEVNULL).returncode:
        git(repo, "fetch", "--no-tags", "--depth=1", "https://github.com/omacom/linux-aurora.git", pin)
    git(repo, "update-ref", "refs/reviews/" + recipe_hash, pin)
    result = {"recipe": rev, "commit": pin, "display_gate": git(repo, "rev-parse", pin + ":" + GATE)}
    save(record, result)
    return result


def rows(items):
    out = {}
    for item in items or []:
        board = item["Board"]
        if board in out:
            raise ValueError("ambiguous board " + board)
        out[board] = item
    return out


def delta(old, new):
    out = {}
    for layer in ("Raw", "Projected"):
        if layer == "Projected" and not (old["KnownLoaders"] and new["KnownLoaders"]):
            continue
        before, after = rows(old[layer]), rows(new[layer])
        for board in sorted(before.keys() | after.keys()):
            for field in ("SoC", *FIELDS):
                a, b = [table.get(board, {}).get(field) or "absent" for table in (before, after)]
                if a != b:
                    out[f"{layer}/{board}/{field}"] = [a, b]
    if not old.get("Compiled") or not new.get("Compiled"):
        raise ValueError("reinspect both original archives before comparing compiled facts")
    for board in sorted(old["Compiled"].keys() | new["Compiled"].keys()):
        before, after = (s["Compiled"].get(board, {}) for s in (old, new))
        for field in sorted(before.keys() | after.keys()):
            a, b = before.get(field, "absent"), after.get(field, "absent")
            if a != b:
                out[f"Compiled/{board}/{field}"] = [a, b]
    return out


def controls(new):
    # These are observations from both audited loader families. A mismatch
    # needs review even when comparing two successive unreviewed kernels.
    if not new["KnownLoaders"]:
        return {"loaders": ["reviewed", "unknown"]}
    projected = rows(new["Projected"])
    drift = {}
    for board, expected in (("j613", "startup"), ("j615", "startup-25g83"), ("j716c", "startup")):
        for field, value in (("GPU", expected), ("Display", expected), ("DisplayEndpoint", "panel")):
            observed = projected.get(board, {}).get(field) or "absent"
            if observed != value:
                drift[f"Projected/{board}/{field}"] = [value, observed]
    return drift


def detect(root, old, new):
    changes = delta(old, new)
    info = {"changes": changes, "same_loaders": all(old[k] == new[k] for k in ("AuraSHA", "UBootSHA")),
            "known_loaders": new["KnownLoaders"], "exact_profile": new["Channel"]["StartupRules"],
            "control_drift": controls(new)}
    for label, data in (("previous", old), ("current", new)):
        info[label] = {k: data["Channel"][k] for k in ("Version", "Kernel", "SHA256", "Aura", "UBoot", "BootPackage")}
        info[label].update({k: data[k] for k in ("RecipeSHA", "AuraSHA", "UBootSHA")})
    boards = sorted({cell.split("/")[1] for cell in changes})
    info["compiled"] = {board: new["Compiled"].get(board, {}) for board in boards}
    info["shadow"] = replay(root, new, exclude=root / identity(new))
    return info


def compare(root, workspace, old, new):
    info = detect(root, old, new)
    changes = info["changes"]
    info["previous"].update(source(root, workspace, old))
    info["current"].update(source(root, workspace, new))
    repo = root / "source.git"
    args = ["diff", "--no-ext-diff", "--no-textconv", "--no-renames"]
    refs = [info["previous"]["commit"], info["current"]["commit"], "--", *SOURCE_PATHS]
    info["source_files"] = git(repo, *args, "--name-only", *refs).splitlines()
    info["gate_changed"] = info["previous"]["display_gate"] != info["current"]["display_gate"]
    # Prefer relevant excerpts to whole source files. Never imply exhaustive review.
    excerpts = {}
    remaining = 24000
    for path in sorted(info["source_files"], key=lambda p: (p != GATE, not any(b in p for b in
                       [k.split("/")[1] for k in changes]), p)):
        if remaining <= 0:
            break
        diff = git(repo, *args, "-U1", *refs[:3], path)
        excerpts[path] = diff[:min(remaining, 2400)]
        remaining -= len(excerpts[path])
    info["excerpts"] = excerpts
    return info


def candidates(info, old, new):
    # Compare the actual rule outputs, including loss of an arrow when a
    # controller becomes available directly in the package. Sleep is raw.
    changes = []
    for layer in ("Raw", "Projected"):
        if not (old[layer] and new[layer]):
            return None
        before, after = rows(old[layer]), rows(new[layer])
        if set(before) != set(after):
            return None
        for board, row in before.items():
            for field in ("SoC", "GPU", "Display", "DisplayEndpoint", "WiFi"):
                if row.get(field) != after[board].get(field):
                    changes.append((board, field))
    if (not old.get("Compiled") or old["Compiled"] != new.get("Compiled")
            or old["Channel"]["BootPackage"] != new["Channel"]["BootPackage"]
            or any(path.startswith("drivers/") for path in info["source_files"])
            or changes or info["control_drift"] or info["gate_changed"]
            or not info["same_loaders"] or not old["Channel"]["StartupRules"]
            or not new["KnownLoaders"] or any(a != b for a, b in info["shadow"].values())):
        return None
    # Only emit the six verified inputs for a human review. Never load a
    # proposal back into the index, or take a version or hash from advice.
    c = info["current"]
    return {k: c[k] for k in ("Version", "SHA256", "Aura", "AuraSHA", "UBoot", "UBootSHA")}


def describe(value):
    if not isinstance(value, list):
        return value
    if len(value) == 1:
        return value[0]
    return f"{len(value)} nodes (" + ", ".join(value) + ")"


def describe_change(key, pair):
    return f"  {key}  {describe(pair[0])} -> {describe(pair[1])}"


def add_review(lines, path, info):
    if path.exists():
        result = json.loads(path.read_text())
        review = validate(result["review"], info)
        lines.extend(["", "Advisory review (" + result["origin"] + ")"])
        for cell in review["priorities"]:
            if cell.startswith("Source/"):
                lines.append("  Inspect " + cell.removeprefix("Source/"))
            else:
                lines.append(describe_change(cell, info["changes"][cell]))
        lines.append(f'{len(result["observations"])} saved assertions for future builds')
        for cell in review["checks"]:
            lines.append(f"  {cell} and its compiled board properties")


def summary(root, channel, directory, previous, error=None):
    """Write plain text so untrusted review prose cannot add markup or links."""
    snapshot_data = json.loads((directory / "snapshot.json").read_text())
    release = snapshot_data["Channel"]
    trees = snapshot_data["Compiled"]
    lines = [f"{channel.upper()}  linux-aurora {release['Version']}",
             datetime.now(timezone.utc).strftime("Checked %Y-%m-%d %H:%M UTC"),
             "Local reader has an exact profile." if release["StartupRules"] else "No exact profile in the local reader.",
             f"{len(trees)} compiled trees including {sum('-' in b for b in trees)} variants.",
             "Declarations and startup projections cannot establish sleep depth, wake or hardware success.", ""]
    report = directory / ("comparison-" + str(previous) + ".json")
    if not previous:
        lines.append("Baseline recorded.")
    elif error and (directory / f"detection-{previous}.json").exists():
        detected = json.loads((directory / f"detection-{previous}.json").read_text())
        lines.append("Package changes saved. Source verification incomplete.")
        for cell, pair in sorted(detected["changes"].items()):
            lines.append(describe_change(cell, pair))
    elif report.exists():
        info = json.loads(report.read_text())
        decision = json.loads((directory / ("decision-" + previous + ".json")).read_text())
        lines.extend(["Previous kernel " + info["previous"]["Version"], "Source " + info["current"]["commit"],
                      "Display gate " + ("changed" if info["gate_changed"] else "unchanged"),
                      "Aura and U-Boot " + ("unchanged" if info["same_loaders"] else "changed"),
                      "Result " + decision["status"], "", "Controller changes"])
        for key, pair in sorted(info["changes"].items()):
            if not key.startswith("Compiled/"):
                lines.append(describe_change(key, pair))
        properties = [k for k in info["changes"] if k.startswith("Compiled/")]
        changed = {k.split("/")[1] for k in properties}
        lines.extend(["", f"{len(properties)} compiled changes across {len(changed)} trees "
                      f"({sum('-' in b for b in changed)} variants)"])
        for key, pair in sorted(info["changes"].items()):
            if key.startswith("Compiled/"):
                lines.append(describe_change(key, pair))
        for key in ("control_drift", "shadow_drift"):
            for cell in decision[key]:
                lines.append("  Review " + describe_change(cell, info["shadow" if key == "shadow_drift" else key][cell]))
        queue = directory / f"queue-{previous}.json"
        if queue.exists():
            state = json.loads(queue.read_text())
            lines.extend(["", "Advisory reviews"])
            for stage in ("primary", "deep"):
                lines.append(f"  {stage.capitalize()} review  {state.get(stage, 'pending')}")
            for reason in state.get("reasons", []):
                lines.append("  Escalation  " + reason)
            if state.get("uncovered"):
                lines.append("  High-priority changes without a selected check")
                lines.extend("    " + cell for cell in state["uncovered"])
            for stage in ("primary", "deep"):
                add_review(lines, directory / f"advice-{stage}-{previous}.json", info)
        elif (directory / f"advice-{previous}.json").exists():
            add_review(lines, directory / f"advice-{previous}.json", info)
        elif not (info["changes"] or info["excerpts"]):
            lines.append("No tracked fact changes. Review the source diff separately.")
        elif not error:
            lines.append("Advisory review pending a private API key.")
    if error:
        lines.append("Review incomplete. See the service journal.")
    tmp = root / (channel + ".tmp")
    tmp.write_text("\n".join(lines) + "\n")
    tmp.replace(root / (channel + ".txt"))


def verify_pair(root, workspace, directory, new, previous, queue_reviews):
    old = json.loads((root / previous / "snapshot.json").read_text())
    report = directory / ("comparison-" + previous + ".json")
    detected = detect(root, old, new)
    if queue_reviews:
        save(directory / f"detection-{previous}.json", detected)
    info = json.loads(report.read_text()) if report.exists() else {}
    if ("compiled" not in info or info["exact_profile"] != new["Channel"]["StartupRules"]
            or info["changes"] != detected["changes"]):
        info = compare(root, workspace, old, new)
        save(report, info)
    elif info["shadow"] != detected["shadow"]:
        # A review of an older release may have finished after
        # this comparison was first saved. Reuse verified source.
        info["shadow"] = detected["shadow"]
        save(report, info)
    proposal = candidates(info, old, new)
    save(directory / ("decision-" + previous + ".json"), {
        "status": "exact profile" if new["Channel"]["StartupRules"] else
                  "candidate for manual review" if proposal else "requires investigation",
        "candidate": None if new["Channel"]["StartupRules"] else proposal,
        "changes_by_layer": {layer: sum(k.startswith(layer + "/") for k in info["changes"])
                             for layer in ("Raw", "Projected", "Compiled")},
        "control_drift": info["control_drift"],
        "shadow_drift": [cell for cell, pair in info["shadow"].items() if pair[0] != pair[1]],
    })
    if queue_reviews:
        queue = directory / f"queue-{previous}.json"
        if not queue.exists():
            save(queue, {"primary": "pending", "deep": "waiting for primary"})
    return info


def refresh_archives(root, workspace, attempted):
    # A newer promotion may already have displaced an unverified release.
    # Finish its archived pair without moving any live channel pointer.
    failed = []
    last_review = max((p.stat().st_mtime_ns for p in root.glob("*/advice-*.json")), default=0)
    for path in sorted(root.glob("*/detection-*.json")):
        directory = path.parent
        previous = path.stem.removeprefix("detection-")
        if (directory, previous) in attempted:
            continue
        # A delayed review may invalidate an archived candidate. Recheck
        # decisions only when new evidence or an unfinished pair exists.
        decision = directory / f"decision-{previous}.json"
        if ((directory / f"queue-{previous}.json").exists() and decision.exists()
                and decision.stat().st_mtime_ns >= last_review):
            continue
        try:
            new = json.loads((directory / "snapshot.json").read_text())
            verify_pair(root, workspace, directory, new, previous, True)
        except Exception as error:
            failed.append(directory.name)
            print(f"Archived comparison {directory.name}: {error}", file=sys.stderr)
    return failed


def run(root, workspace, binary, config, *, queue_reviews=False):
    queue_reviews = queue_reviews or (config / "primary-model").exists()
    failures = []
    attempted = set()
    for channel in CHANNELS:
        directory = previous = None
        try:
            directory, new = snapshot(root, binary, channel)
            marker = root / (channel + ".json")
            last = json.loads(marker.read_text()) if marker.exists() else {}
            observed = root / (channel + "-observed.json")
            if queue_reviews and observed.exists():
                last = json.loads(observed.read_text())
            key = directory.name
            previous = last.get("previous") if last.get("current") == key else last.get("current")
            if not previous and not new["Channel"]["StartupRules"]:
                raise ValueError("first observation has no reviewed baseline")
            if previous:
                if queue_reviews:
                    save(observed, {"current": key, "previous": previous})
                attempted.add((directory, previous))
                info = verify_pair(root, workspace, directory, new, previous, queue_reviews)
            save(marker, {"current": key, "previous": previous, "version": new["Channel"]["Version"],
                          "checked": int(time.time()), "reviewed": new["Channel"]["StartupRules"]})
            if previous and not queue_reviews:
                # Never attach an Edge comparison to a different Stable baseline.
                path = directory / ("advice-" + previous + ".json")
                if ((info["changes"] or info["excerpts"]) and not path.exists()
                        and not migrate(directory, path, info, new)):
                    if (config / "openrouter.key").exists():
                        try:
                            advise(root, directory, path, info, new, config)
                        except Exception as error:
                            summary(root, channel, directory, previous, error)
                            raise
                    else:
                        print(channel, "analysis saved, waiting for a private API key", flush=True)
            summary(root, channel, directory, previous)
            print(channel, new["Channel"]["Version"], key, flush=True)
        except Exception as error:
            failures.append(channel)
            if directory and (queue_reviews or not (directory / ("comparison-" + str(previous) + ".json")).exists()):
                summary(root, channel, directory, previous, error)
            print(f"{channel}: {type(error).__name__}: {error}", file=sys.stderr)
    if queue_reviews:
        failures.extend(refresh_archives(root, workspace, attempted))
    return int(bool(failures))


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("state", "workspace", "inspector", "config"):
        parser.add_argument("--" + name, type=Path, required=True)
    parser.add_argument("--queue-reviews", action="store_true")
    options = parser.parse_args()
    options.state.mkdir(parents=True, exist_ok=True)
    with (options.state / "lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        sys.exit(run(options.state, options.workspace, options.inspector, options.config, queue_reviews=options.queue_reviews))
