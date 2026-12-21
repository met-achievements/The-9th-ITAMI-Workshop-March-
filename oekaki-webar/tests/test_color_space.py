import io
import json
import os
from pathlib import Path
import struct
import sys
import tempfile
import unittest
from unittest.mock import patch

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from check_baked_color import BakeColorMismatch, MeshGLB, verify_bake
from color_space import (COLOR_ENCODING, COLOR_KEY, color_encoding, correct_legacy_texture,
                         linearize_vertex_colors, mark_corrected_color, read_glb, write_glb)
from texture import bake_color_glb, correct_model_colors, has_baked_color, needs_color_correction


def fixture(rgb=(239, 102, 93), textured=False, shared=False):
    """Tiny independently colored triangle; texture precedes geometry to test offsets."""
    doc = {"asset": {"version": "2.0"}, "buffers": [{"byteLength": 0}],
           "scene": 0, "scenes": [{"nodes": [0]}], "nodes": [{"mesh": 0}],
           "bufferViews": [], "accessors": [], "meshes": [{"primitives": []}]}
    binary = bytearray()

    def view(data):
        binary.extend(b"\0" * (-len(binary) % 4))
        index = len(doc["bufferViews"])
        doc["bufferViews"].append({"buffer": 0, "byteOffset": len(binary), "byteLength": len(data)})
        binary.extend(data)
        return index

    def accessor(values, kind, component, normalized=False):
        index = len(doc["accessors"])
        item = {"bufferView": view(values.tobytes()), "componentType": component,
                "type": kind, "count": len(values)}
        if normalized:
            item["normalized"] = True
        if kind == "VEC3":
            item["min"] = values.min(axis=0).tolist()
            item["max"] = values.max(axis=0).tolist()
        doc["accessors"].append(item)
        return index

    if textured:
        png = io.BytesIO()
        Image.new("RGBA", (8, 8), (*rgb, 173)).save(png, format="PNG")
        doc["images"] = [{"bufferView": view(png.getvalue()), "mimeType": "image/png"}]
        doc["textures"] = [{"source": 0}]
        doc["materials"] = [{"name": "Drawing color", "pbrMetallicRoughness": {"baseColorTexture": {"index": 0}}}]
    positions = accessor(np.array([[0, 0, 0], [1, 0, 0], [0, 1, 0]], dtype="<f4"), "VEC3", 5126)
    indices = accessor(np.array([0, 1, 2], dtype="<u4"), "SCALAR", 5125)
    attributes = {"POSITION": positions}
    if textured:
        attributes["TEXCOORD_0"] = accessor(np.array([[0, 0], [1, 0], [0, 1]], dtype="<f4"), "VEC2", 5126)
    else:
        attributes["COLOR_0"] = accessor(np.array([(*rgb, 173)] * 3, dtype="u1"), "VEC4", 5121, True)
    primitive = {"attributes": attributes, "indices": indices}
    if textured:
        primitive["material"] = 0
    doc["meshes"][0]["primitives"].append(primitive)
    if shared:
        doc["meshes"][0]["primitives"].append(json.loads(json.dumps(primitive)))
    return write_glb(doc, binary)


def png_pixels(raw):
    doc, binary = read_glb(raw)
    view = doc["bufferViews"][doc["images"][0]["bufferView"]]
    offset = view.get("byteOffset", 0)
    return np.array(Image.open(io.BytesIO(binary[offset:offset + view["byteLength"]])).convert("RGBA"))


class ColorSpaceTests(unittest.TestCase):
    @unittest.skipUnless(os.environ.get("BLENDER_BIN"), "Set BLENDER_BIN for a real Blender bake")
    def test_real_blender_preserves_red_yellow_and_dark_srgb(self):
        with tempfile.TemporaryDirectory() as directory:
            for rgb in [(239, 102, 93), (255, 191, 66), (52, 45, 45)]:
                with self.subTest(rgb=rgb):
                    path = Path(directory) / "baked.glb"
                    bake_color_glb(fixture(rgb), path)
                    self.assertTrue(has_baked_color(path))
                    self.assertFalse(needs_color_correction(path))
                    baked = MeshGLB(path.read_bytes())
                    uv = baked.attribute("TEXCOORD_0").mean(axis=0)
                    pixels = png_pixels(path.read_bytes())
                    y, x = (uv[::-1] * pixels.shape[:2]).astype(int)
                    np.testing.assert_allclose(pixels[y, x, :3], rgb, atol=2)

    def test_vertex_srgb_is_decoded_into_float_linear_glTF_without_losing_alpha(self):
        raw = fixture((128, 64, 255), shared=True)
        result = linearize_vertex_colors(raw)
        source, corrected = MeshGLB(raw), MeshGLB(result)
        # Standard sRGB transfer values, independent of the implementation helper.
        np.testing.assert_allclose(corrected.attribute("COLOR_0")[0],
                                   [0.2158605, 0.05126946, 1.0, 173 / 255], atol=1e-7)
        np.testing.assert_array_equal(source.attribute("POSITION"), corrected.attribute("POSITION"))
        color_index = corrected.primitive["attributes"]["COLOR_0"]
        self.assertEqual(corrected.doc["accessors"][color_index]["componentType"], 5126)
        self.assertEqual(corrected.doc["meshes"][0]["primitives"][1]["attributes"]["COLOR_0"], color_index)
        self.assertEqual(linearize_vertex_colors(result), result)

    def test_legacy_png_is_repaired_once_even_when_two_primitives_share_it(self):
        legacy = fixture((248, 170, 163), textured=True, shared=True)
        result = correct_legacy_texture(legacy)
        pixels = png_pixels(result)
        np.testing.assert_allclose(pixels[0, 0, :3], [239, 103, 93], atol=1)
        np.testing.assert_array_equal(pixels[:, :, 3], 173)
        self.assertEqual(correct_legacy_texture(result), result)
        doc, binary = read_glb(result)
        self.assertEqual(doc["asset"]["extras"][COLOR_KEY], COLOR_ENCODING)
        for attribute in ["POSITION", "TEXCOORD_0"]:
            np.testing.assert_array_equal(MeshGLB(legacy).attribute(attribute), MeshGLB(result).attribute(attribute))
        self.assertEqual(len(result), struct.unpack_from("<I", result, 8)[0])
        self.assertTrue(all(v.get("byteOffset", 0) % 4 == 0 for v in doc["bufferViews"]))
        self.assertEqual(doc["buffers"][0]["byteLength"], len(binary))

    def test_verifier_rejects_old_washed_out_color_and_accepts_correct_srgb(self):
        linear = linearize_vertex_colors(fixture())
        verify_bake(linear, fixture(textured=True))
        with self.assertRaisesRegex(BakeColorMismatch, "一致しません"):
            verify_bake(linear, fixture((248, 170, 163), textured=True))

    def test_color_check_retries_only_failed_bake_with_smaller_margin(self):
        raw = fixture()
        good = fixture(textured=True)
        bad = fixture((248, 170, 163), textured=True)
        cases = [
            ("normal", [good], ["0.012"], True),
            ("recovered", [bad, good], ["0.012", "0.003"], True),
            ("still failed", [bad, bad], ["0.012", "0.003"], False),
        ]
        for name, results, expected_margins, succeeds in cases:
            with self.subTest(name=name), tempfile.TemporaryDirectory() as directory:
                destination = Path(directory) / "model.glb"
                destination.write_bytes(b"previous model")
                pending = iter(results)
                margins = []

                def fake_blender(command, *, check):
                    self.assertTrue(check)
                    source, output, option, margin = command[-4:]
                    self.assertEqual(Path(source).read_bytes(), linearize_vertex_colors(raw))
                    self.assertEqual(option, "--island-margin")
                    margins.append(margin)
                    Path(output).write_bytes(next(pending))

                with patch("texture.subprocess.run", side_effect=fake_blender):
                    if succeeds:
                        bake_color_glb(raw, destination)
                        self.assertEqual(destination.read_bytes(), mark_corrected_color(good))
                    else:
                        with self.assertRaises(BakeColorMismatch):
                            bake_color_glb(raw, destination)
                        self.assertEqual(destination.read_bytes(), b"previous model")
                self.assertEqual(margins, expected_margins)

    def test_invalid_output_is_not_retried(self):
        def fake_blender(command, *, check):
            Path(command[-3]).write_bytes(b"invalid output")

        with tempfile.TemporaryDirectory() as directory:
            destination = Path(directory) / "model.glb"
            with patch("texture.subprocess.run", side_effect=fake_blender) as blender:
                with self.assertRaisesRegex(ValueError, "有効なテクスチャ付きGLB"):
                    bake_color_glb(fixture(), destination)
                blender.assert_called_once()
            self.assertFalse(destination.exists())

    def test_correct_new_bake_is_marked_without_changing_its_texture(self):
        raw = fixture(textured=True)
        corrected = mark_corrected_color(raw)
        np.testing.assert_array_equal(png_pixels(raw), png_pixels(corrected))
        self.assertEqual(correct_legacy_texture(corrected), corrected)

    def test_scan_imports_without_numpy_or_pillow(self):
        # Scan runs on a fresh Actions Python before image dependencies are installed.
        import subprocess
        scripts = str(Path(__file__).resolve().parents[1] / "scripts")
        subprocess.run([sys.executable, "-S", "-c",
                        f"import sys; sys.path.insert(0, {scripts!r}); import convert"], check=True)

    def test_file_repair_is_atomic_and_does_not_change_status_or_drawing(self):
        with tempfile.TemporaryDirectory() as directory:
            directory = Path(directory)
            path = directory / "05.glb"
            path.write_bytes(fixture((248, 170, 163), textured=True))
            status = directory / "status.json"
            status.write_text('{"state":"ready","source":"original"}', encoding="utf-8")
            self.assertTrue(has_baked_color(path))
            self.assertTrue(needs_color_correction(path))
            self.assertTrue(correct_model_colors(path))
            self.assertFalse(needs_color_correction(path))
            self.assertFalse(correct_model_colors(path))
            self.assertEqual(color_encoding(path), COLOR_ENCODING)
            self.assertEqual(status.read_text(encoding="utf-8"), '{"state":"ready","source":"original"}')

    def test_unknown_material_is_left_untouched(self):
        doc, binary = read_glb(fixture(textured=True))
        doc["materials"][0]["name"] = "Other asset"
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "model.glb"
            raw = write_glb(doc, binary)
            path.write_bytes(raw)
            with self.assertRaisesRegex(ValueError, "legacy workshop"):
                correct_model_colors(path)
            self.assertEqual(path.read_bytes(), raw)


if __name__ == "__main__":
    unittest.main()
