import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from build_site import build
import save_results


PNG = b"\x89PNG\r\n\x1a\noriginal drawing"
MARKERS = {"marker.png": b"QR PNG", "marker.svg": b"QR SVG", "pattern.patt": b"AR pattern"}


def command(repository, *args):
    result = subprocess.run(["git", "-C", str(repository), *args],
                            stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if result.returncode:
        raise RuntimeError(result.stderr.decode(errors="replace"))
    return result.stdout.decode().strip()


def write(root, path, content):
    destination = root / path
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_bytes(content if isinstance(content, bytes) else content.encode())


def ready(root, slot, drawing=PNG, model=b"generated model"):
    directory = "oekaki-webar/assets/" + slot + "/"
    write(root, directory + "drawing.png", drawing)
    write(root, directory + slot + ".glb", model)
    write(root, directory + "status.json", json.dumps({
        "state": "ready", "source": hashlib.sha256(drawing).hexdigest(),
    }) + "\n")


class DrawingResetTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix="oekaki-reset-test-")
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.remote = self.root / "remote.git"
        self.staff = self.root / "staff"
        self.staff.mkdir()
        command(self.root, "init", "--bare", "--initial-branch=main", str(self.remote))
        command(self.staff, "init", "--initial-branch=main")
        command(self.staff, "config", "user.name", "Workshop test")
        command(self.staff, "config", "user.email", "workshop@example.test")
        command(self.staff, "remote", "add", "origin", str(self.remote))
        ready(self.staff, "01")
        ready(self.staff, "02", model=b"other work")
        for slot in ("01", "02", "03", "100"):
            for name, content in MARKERS.items():
                write(self.staff, "oekaki-webar/assets/" + slot + "/" + name, content)
        self.cards = {"01": {"owner": "first", "drawing": "old-blob"},
                      "02": {"owner": "second", "drawing": "other-blob"},
                      "03": {"owner": "drawing-now", "expires": 9999999999999}}
        self.save_cards()
        write(self.staff, "oekaki-webar/site/index.html", "Workshop")
        write(self.staff, "christmas-snow-globe/assets/01/01.glb", b"unrelated model")
        write(self.staff, "oekaki-webar/rankings/event.json", "[]\n")
        self.push("Initial workshop")
        self.converter = self.root / "converter"
        command(self.root, "clone", "--quiet", str(self.remote), str(self.converter))

    def save_cards(self):
        write(self.staff, "oekaki-webar/reservations/cards.json", json.dumps(self.cards) + "\n")

    def push(self, message):
        command(self.staff, "add", ".")
        command(self.staff, "commit", "-m", message)
        command(self.staff, "push", "origin", "main")

    def publish(self):
        return save_results.publish(self.converter / "oekaki-webar")

    def update_staff(self):
        command(self.staff, "pull", "--ff-only", "origin", "main")

    def assert_markers(self, slot="01"):
        for name, content in MARKERS.items():
            self.assertEqual((self.staff / "oekaki-webar/assets" / slot / name).read_bytes(), content)

    def test_deleted_png_resets_only_its_work_and_is_absent_from_public_catalog(self):
        (self.staff / "oekaki-webar/assets/01/drawing.png").unlink()
        self.push("Reset work 01")
        self.assertTrue(self.publish())
        self.update_staff()
        directory = self.staff / "oekaki-webar/assets/01"
        self.assertEqual({path.name for path in directory.iterdir()}, set(MARKERS))
        self.assert_markers()
        self.assertEqual((self.staff / "oekaki-webar/assets/02/02.glb").read_bytes(), b"other work")
        cards = json.loads((self.staff / "oekaki-webar/reservations/cards.json").read_bytes())
        self.assertNotIn("01", cards)
        self.assertEqual(cards["02"], self.cards["02"])
        self.assertEqual(cards["03"], self.cards["03"])
        self.assertEqual((self.staff / "christmas-snow-globe/assets/01/01.glb").read_bytes(), b"unrelated model")
        self.assertEqual((self.staff / "oekaki-webar/rankings/event.json").read_text(), "[]\n")
        previous = Path.cwd()
        try:
            os.chdir(self.staff / "oekaki-webar")
            output = self.root / "public"
            build(output)
        finally:
            os.chdir(previous)
        self.assertNotIn("01", json.loads((output / "catalog.json").read_bytes()))
        self.assertFalse((output / "assets/01/01.glb").exists())
        self.assertEqual((output / "assets/01/marker.png").read_bytes(), MARKERS["marker.png"])

    def test_reused_number_accepts_new_work_and_keeps_the_same_qr(self):
        (self.staff / "oekaki-webar/assets/01/drawing.png").unlink()
        self.push("Reset work 01")
        self.publish()
        self.update_staff()
        ready(self.staff, "01", PNG + b"new", b"new model")
        self.cards["01"] = {"owner": "new-visitor", "drawing": "new-blob"}
        self.save_cards()
        self.push("Receive next visitor")
        # The previous conversion run still holds the original drawing and model.
        self.assertFalse(self.publish())
        self.update_staff()
        self.assertEqual((self.staff / "oekaki-webar/assets/01/01.glb").read_bytes(), b"new model")
        self.assert_markers()

    def test_deleted_input_during_push_is_rechecked_before_retry(self):
        ready(self.converter, "01", model=b"late old model")
        original_git = save_results.git
        raced = False

        def race(repository, *args, **kwargs):
            nonlocal raced
            if args[0] == "push" and not raced:
                raced = True
                (self.staff / "oekaki-webar/assets/01/drawing.png").unlink()
                self.push("Delete input while conversion is saving")
            return original_git(repository, *args, **kwargs)

        with patch.object(save_results, "git", side_effect=race), patch.object(save_results.time, "sleep"):
            self.assertTrue(self.publish())
        self.update_staff()
        self.assertTrue(raced)
        self.assertFalse((self.staff / "oekaki-webar/assets/01/01.glb").exists())
        self.assertFalse((self.staff / "oekaki-webar/assets/01/status.json").exists())
        self.assert_markers()

    def test_multiple_deletions_include_card_100_and_keep_every_qr(self):
        ready(self.staff, "100", model=b"last card model")
        for slot in ("01", "02", "100"):
            (self.staff / "oekaki-webar/assets" / slot / "drawing.png").unlink()
        self.push("Reset several works together")
        self.assertTrue(self.publish())
        self.update_staff()
        for slot in ("01", "02", "100"):
            self.assertEqual({path.name for path in (self.staff / "oekaki-webar/assets" / slot).iterdir()}, set(MARKERS))
            self.assert_markers(slot)

    def test_concurrent_new_lease_and_other_station_changes_survive_retry(self):
        (self.staff / "oekaki-webar/assets/01/drawing.png").unlink()
        self.push("Delete work before new reservation")
        original_git = save_results.git
        raced = False

        def race(repository, *args, **kwargs):
            nonlocal raced
            if args[0] == "push" and not raced:
                raced = True
                self.cards["01"] = {"owner": "next-visitor", "expires": 9999999999999}
                self.cards["04"] = {"owner": "another-station", "expires": 9999999999999}
                self.save_cards()
                self.push("Reserve the reused number and another card")
            return original_git(repository, *args, **kwargs)

        with patch.object(save_results, "git", side_effect=race), patch.object(save_results.time, "sleep"):
            self.assertTrue(self.publish())
        self.update_staff()
        self.assertEqual(json.loads((self.staff / "oekaki-webar/reservations/cards.json").read_bytes()), self.cards)
        self.assertFalse((self.staff / "oekaki-webar/assets/01/01.glb").exists())

    def test_legacy_drawings_migrate_only_if_they_still_exist_on_main(self):
        write(self.staff, "oekaki-webar/drawings/04.png", PNG + b"legacy")
        self.push("Receive legacy input")
        self.assertTrue(self.publish())
        self.update_staff()
        self.assertEqual((self.staff / "oekaki-webar/assets/04/drawing.png").read_bytes(), PNG + b"legacy")
        self.assertFalse((self.staff / "oekaki-webar/drawings/04.png").exists())
        (self.staff / "oekaki-webar/assets/04/drawing.png").unlink()
        write(self.staff, "oekaki-webar/assets/04/04.glb", b"old legacy model")
        self.push("Reset migrated input")
        self.assertTrue(self.publish())
        self.update_staff()
        self.assertFalse((self.staff / "oekaki-webar/assets/04/04.glb").exists())

    def test_current_results_save_once_and_leave_converter_checkout_and_index_alone(self):
        ready(self.converter, "01", model=b"finished conversion")
        write(self.converter, "operator-note.txt", "local staged note")
        command(self.converter, "add", "operator-note.txt")
        before = command(self.converter, "status", "--porcelain")
        head = command(self.converter, "rev-parse", "HEAD")
        self.assertTrue(self.publish())
        self.assertEqual(command(self.converter, "status", "--porcelain"), before)
        self.assertEqual(command(self.converter, "rev-parse", "HEAD"), head)
        self.assertFalse(self.publish())
        self.update_staff()
        self.assertEqual((self.staff / "oekaki-webar/assets/01/01.glb").read_bytes(), b"finished conversion")
        self.assertFalse((self.staff / "operator-note.txt").exists())


if __name__ == "__main__":
    unittest.main()
