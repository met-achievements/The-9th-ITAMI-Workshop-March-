"""Reconstruct existing drawings in temporary storage and record production color checks."""

import argparse
import contextlib
import hashlib
import io
import json
import os
from pathlib import Path
import re
import tempfile

import convert as converter
from texture import has_baked_color, needs_color_correction


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--report", type=Path, required=True)
    parser.add_argument("cards", nargs="+")
    args = parser.parse_args()

    source_root = Path(__file__).resolve().parents[1] / "assets"
    results = {}
    original_bake = converter.bake_color_glb

    def record_bake(raw, output):
        result = results[output.stem]
        log = io.StringIO()
        failure = None
        try:
            with contextlib.redirect_stdout(log):
                original_bake(raw, output)
        except Exception as error:
            failure = str(error)
            result["bake_error"] = f"{type(error).__name__}: {error}"
            raise
        finally:
            transcript = log.getvalue()
            print(transcript, end="", flush=True)
            if failure:
                transcript += "\n" + failure
            result["attempts"] = [
                {"mean_error": float(mean), "high_error_area_percent": float(area)}
                for mean, area in re.findall(
                    r"mean error (\d+\.\d+), high error area (\d+\.\d+)%",
                    transcript,
                )
            ]

    with tempfile.TemporaryDirectory(dir=args.report.resolve().parent) as temp:
        store = Path(temp)
        items = []
        for card in args.cards:
            source = source_root / card / "drawing.png"
            if not re.fullmatch(r"\d{2,3}", card) or not source.is_file():
                raise ValueError(f"No original drawing for card {card}")
            published = source_root / card / f"{card}.glb"
            digest = hashlib.sha256(source.read_bytes()).hexdigest()
            published_state = json.loads((source.parent / "status.json").read_text(encoding="utf-8"))
            results[card] = {
                "card": card,
                "drawing_sha256": digest,
                "published_status": published_state["state"],
                "published_source_matches": published_state["source"] == digest,
                "published_model_exists": published.is_file(),
                "published_model_has_baked_color": published.is_file() and has_baked_color(published),
                "attempts": [],
            }
            (store / card).mkdir()
            items.append((card, source, digest))

        converter.bake_color_glb = record_bake
        try:
            failed = converter.convert(items, store)
        finally:
            converter.bake_color_glb = original_bake

        for card, _, digest in items:
            result = results[card]
            state = json.loads((store / card / "status.json").read_text(encoding="utf-8"))
            generated = store / card / f"{card}.glb"
            result["state"] = state["state"]
            result["generated_model_verified"] = (
                state == {"state": "ready", "source": digest}
                and generated.is_file()
                and has_baked_color(generated)
                and not needs_color_correction(generated)
            )
            print(f"COLOR_RESULT {json.dumps(result, ensure_ascii=False)}", flush=True)

    report = {
        "asset_snapshot": os.environ.get("ASSET_SNAPSHOT"),
        "validation_commit": os.environ.get("GITHUB_SHA"),
        "cards": list(results.values()),
    }
    args.report.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    return int(failed or not all(result["generated_model_verified"] for result in results.values()))


if __name__ == "__main__":
    raise SystemExit(main())
