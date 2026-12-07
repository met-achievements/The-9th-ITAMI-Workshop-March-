"""Save conversion results against current main without reviving deleted drawings."""

import json
import os
from pathlib import Path
import subprocess
import tempfile
import time

from slots import SLOTS, read_status, source_digest


def git(repository, *args, data=None, env=None, check=True):
    return subprocess.run(
        ["git", "-C", str(repository), *args], input=data, env=env,
        stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=check,
    )


def regular_file(path):
    return path.is_file() and not path.is_symlink() and not path.parent.is_symlink()


def generated_results(workshop, repository):
    results = {}
    for slot in SLOTS:
        directory = workshop / "assets" / slot
        image = directory / "drawing.png"
        if not regular_file(image):
            image = workshop / "drawings" / f"{slot}.png"
        status = directory / "status.json"
        if not regular_file(image) or not regular_file(status):
            continue
        recorded = read_status(directory)
        if recorded.get("source") != source_digest(image):
            continue
        files = {"status.json": status.read_bytes()}
        model = directory / f"{slot}.glb"
        if recorded.get("state") == "ready" and regular_file(model):
            files[model.name] = model.read_bytes()
        sha = git(repository, "hash-object", "--stdin", data=image.read_bytes()).stdout.strip()
        results[slot] = (sha, files)
    return results


def plan_changes(repository, head, prefix, results):
    listing = git(repository, "ls-tree", "-rz", head, "--", prefix).stdout
    files = {}
    for entry in listing.split(b"\0"):
        if entry:
            metadata, path = entry.split(b"\t", 1)
            mode, kind, sha = metadata.split()
            if kind == b"blob" and mode in (b"100644", b"100755"):
                files[path.decode("utf-8")] = sha

    changes = {}
    empty = set()
    for slot in SLOTS:
        directory = prefix + "assets/" + slot + "/"
        drawing = directory + "drawing.png"
        legacy = prefix + "drawings/" + slot + ".png"
        source = files.get(drawing) or files.get(legacy)
        if source is None:
            empty.add(slot)
            for name in (slot + ".glb", "status.json"):
                if directory + name in files:
                    changes[directory + name] = None
            continue
        if drawing not in files and legacy in files:
            # Migrate only a legacy PNG that still exists on current main.
            changes[drawing] = git(repository, "cat-file", "blob", source.decode()).stdout
            changes[legacy] = None
        if slot in results and results[slot][0] == source:
            for name, data in results[slot][1].items():
                changes[directory + name] = data

    registry = prefix + "reservations/cards.json"
    if registry in files:
        cards = json.loads(git(repository, "cat-file", "blob", files[registry].decode()).stdout)
        # Submitted receipts can be removed. A station already drawing again keeps its lease.
        removed = [slot for slot in empty if isinstance(cards.get(slot), dict)
                   and "drawing" in cards[slot] and "expires" not in cards[slot]]
        if removed:
            for slot in removed:
                del cards[slot]
            changes[registry] = (json.dumps(cards, indent=2) + "\n").encode("utf-8")
    return changes


def publish(workshop, remote="origin", branch="main", attempts=5):
    workshop = Path(workshop).resolve()
    repository = Path(git(workshop, "rev-parse", "--show-toplevel").stdout.decode().strip())
    relative = workshop.relative_to(repository).as_posix()
    prefix = relative + "/" if relative != "." else ""
    results = generated_results(workshop, repository)
    # An isolated index leaves the converter's checkout and normal index untouched.
    with tempfile.TemporaryDirectory(prefix="oekaki-results-") as temporary:
        env = {**os.environ, "GIT_INDEX_FILE": str(Path(temporary) / "index")}
        for attempt in range(attempts):
            git(repository, "fetch", "--quiet", remote, branch)
            head = git(repository, "rev-parse", "FETCH_HEAD").stdout.decode().strip()
            changes = plan_changes(repository, head, prefix, results)
            git(repository, "read-tree", head, env=env)
            for path, data in changes.items():
                if data is None:
                    git(repository, "update-index", "--force-remove", "--", path, env=env)
                else:
                    sha = git(repository, "hash-object", "-w", "--stdin", data=data).stdout.decode().strip()
                    git(repository, "update-index", "--add", "--cacheinfo", "100644", sha, path, env=env)
            tree = git(repository, "write-tree", env=env).stdout.strip()
            if tree == git(repository, "rev-parse", head + "^{tree}").stdout.strip():
                print("No conversion results or drawing resets to save.")
                return False
            commit = git(
                repository, "-c", "user.name=github-actions[bot]", "-c",
                "user.email=41898282+github-actions[bot]@users.noreply.github.com",
                "commit-tree", tree.decode(), "-p", head,
                "-m", "Save generated models and reset deleted drawings",
            ).stdout.decode().strip()
            pushed = git(repository, "push", remote, commit + ":refs/heads/" + branch, check=False)
            if pushed.returncode == 0:
                print(f"Saved current conversion results and drawing resets: {commit}")
                return True
            if attempt + 1 < attempts:
                # Re-read main and rebuild the changes if a station submitted or reserved meanwhile.
                time.sleep(attempt + 1)
        raise RuntimeError(pushed.stderr.decode(errors="replace"))


if __name__ == "__main__":
    publish(Path.cwd())
