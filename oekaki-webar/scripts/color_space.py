"""Keep TripoSR's image-space RGB values consistent with glTF's color rules."""
import io
import json
import struct


COLOR_ENCODING = "triposr-srgb-v1"
COLOR_KEY = "oekaki_color_encoding"
VERTEX_KEY = "oekaki_vertex_color_encoding"


def read_glb(raw):
    if len(raw) < 28 or struct.unpack_from("<4sII", raw) != (b"glTF", 2, len(raw)):
        raise ValueError("Invalid GLB header")
    size, kind = struct.unpack_from("<I4s", raw, 12)
    end = 20 + size
    if kind != b"JSON" or end + 8 > len(raw):
        raise ValueError("Invalid GLB JSON chunk")
    doc = json.loads(raw[20:end])
    binary_size, kind = struct.unpack_from("<I4s", raw, end)
    if kind != b"BIN\0" or end + 8 + binary_size != len(raw):
        raise ValueError("Expected one embedded GLB binary chunk")
    buffers = doc.get("buffers", [])
    if len(buffers) != 1 or "uri" in buffers[0] or buffers[0]["byteLength"] > binary_size:
        raise ValueError("Expected one self-contained GLB buffer")
    return doc, bytearray(raw[end + 8:end + 8 + buffers[0]["byteLength"]])


def write_glb(doc, binary):
    doc["buffers"][0]["byteLength"] = len(binary)
    metadata = json.dumps(doc, separators=(",", ":")).encode("utf-8")
    metadata += b" " * (-len(metadata) % 4)
    payload = bytes(binary) + b"\0" * (-len(binary) % 4)
    length = 12 + 8 + len(metadata) + 8 + len(payload)
    return (struct.pack("<4sII", b"glTF", 2, length)
            + struct.pack("<I4s", len(metadata), b"JSON") + metadata
            + struct.pack("<I4s", len(payload), b"BIN\0") + payload)


def color_encoding(path):
    """Read metadata without importing image libraries; also used by CI's scan."""
    with path.open("rb") as handle:
        header = handle.read(20)
        if len(header) != 20:
            return None
        magic, version, length, size, kind = struct.unpack("<4sIII4s", header)
        if (magic, version, kind) != (b"glTF", 2, b"JSON") or size > length - 20:
            return None
        return json.loads(handle.read(size)).get("asset", {}).get("extras", {}).get(COLOR_KEY)


def srgb_to_linear(values):
    import numpy as np

    return np.where(values <= 0.04045, values / 12.92, ((values + 0.055) / 1.055) ** 2.4)


def linearize_vertex_colors(raw):
    """TripoSR RGB is sRGB; glTF COLOR_0 must be linear, including in Blender.

    Use float accessors so decoding does not quantize dark colors back to 8 bits.
    Geometry, alpha and all other attributes stay unchanged.
    """
    import numpy as np
    from check_baked_color import MeshGLB

    doc, binary = read_glb(raw)
    extras = doc["asset"].setdefault("extras", {})
    if extras.get(VERTEX_KEY) == COLOR_ENCODING:
        return raw
    if VERTEX_KEY in extras:
        raise ValueError("Unknown vertex color encoding")
    original = MeshGLB(raw)
    converted = {}
    for mesh in doc["meshes"]:
        for primitive in mesh["primitives"]:
            index = primitive["attributes"]["COLOR_0"]
            if index not in converted:
                colors = original.accessor(index).astype("<f4", copy=True)
                if not np.isfinite(colors).all() or colors.min() < 0 or colors.max() > 1:
                    raise ValueError("TripoSR vertex colors must be normalized RGB(A)")
                colors[:, :3] = srgb_to_linear(colors[:, :3])
                binary.extend(b"\0" * (-len(binary) % 4))
                view = len(doc["bufferViews"])
                doc["bufferViews"].append({"buffer": 0, "byteOffset": len(binary), "byteLength": colors.nbytes})
                binary.extend(colors.tobytes())
                converted[index] = len(doc["accessors"])
                doc["accessors"].append({"bufferView": view, "componentType": 5126,
                                         "count": len(colors), "type": doc["accessors"][index]["type"]})
            primitive["attributes"]["COLOR_0"] = converted[index]
    extras[VERTEX_KEY] = COLOR_ENCODING
    return write_glb(doc, binary)


def mark_corrected_color(raw):
    doc, binary = read_glb(raw)
    doc["asset"].setdefault("extras", {})[COLOR_KEY] = COLOR_ENCODING
    return write_glb(doc, binary)


def correct_legacy_texture(raw):
    """Undo the old extra sRGB encoding once, without regenerating any geometry."""
    import numpy as np
    from PIL import Image

    doc, binary = read_glb(raw)
    extras = doc["asset"].setdefault("extras", {})
    if extras.get(COLOR_KEY) == COLOR_ENCODING:
        return raw
    if COLOR_KEY in extras:
        raise ValueError("Unknown baked color encoding")
    image_views = set()
    for mesh in doc["meshes"]:
        for primitive in mesh["primitives"]:
            material = doc["materials"][primitive["material"]]
            # Only migrate the project's own legacy TripoSR baker output.
            if material.get("name") != "Drawing color":
                raise ValueError("Not a legacy workshop color material")
            base = material["pbrMetallicRoughness"]["baseColorTexture"]
            image = doc["images"][doc["textures"][base["index"]]["source"]]
            if image.get("mimeType") != "image/png" or "uri" in image:
                raise ValueError("Expected embedded PNG base color")
            image_views.add(image["bufferView"])
    if not image_views:
        raise ValueError("No legacy base color texture")
    lut = np.rint(srgb_to_linear(np.arange(256, dtype=np.float64) / 255) * 255).astype(np.uint8)
    for index in sorted(image_views, key=lambda i: doc["bufferViews"][i].get("byteOffset", 0), reverse=True):
        view = doc["bufferViews"][index]
        start = view.get("byteOffset", 0)
        end = start + view["byteLength"]
        for other_index, other in enumerate(doc["bufferViews"]):
            left = other.get("byteOffset", 0)
            if other_index != index and left < end and left + other["byteLength"] > start:
                raise ValueError("Overlapping texture buffer views cannot be migrated")
        with Image.open(io.BytesIO(binary[start:end])) as image:
            mode = "RGBA" if "A" in image.getbands() or "transparency" in image.info else "RGB"
            pixels = np.array(image.convert(mode))
        pixels[:, :, :3] = lut[pixels[:, :, :3]]
        output = io.BytesIO()
        Image.fromarray(pixels).save(output, format="PNG")
        png = output.getvalue()
        # Shift subsequent buffer views only by multiples of four bytes.
        replacement = png + b"\0" * ((view["byteLength"] - len(png)) % 4)
        delta = len(replacement) - view["byteLength"]
        binary[start:end] = replacement
        view["byteLength"] = len(png)
        for other_index, other in enumerate(doc["bufferViews"]):
            if other_index != index and other.get("byteOffset", 0) >= end:
                other["byteOffset"] = other.get("byteOffset", 0) + delta
    extras[COLOR_KEY] = COLOR_ENCODING
    return write_glb(doc, binary)
