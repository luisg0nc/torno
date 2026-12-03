"""What the app's scene draws of a build: a glTF binary and the ref map beside it, and the names its parts go by.

One layout is drawn, the model's first: ``assembly`` of a model that has one. Each of its parts is a node named the
part's node name, whose mesh has the part's faces as triangles in their order, in a primitive for each run of one
colour (``colours.py``), and its edges as lines, which stay dark. Everything is in
millimetres, Z up, in the object frame: the vertices are posed, so no node has a transform. The ref map names the
triangles of each face ``<node>/F<i>``, in the order of ``topo.faces``, and each node itself ``<node>``.

A group of the model's ``groups(p)`` is a node of its own, with the nodes of its parts under it and nothing else: no
mesh and no transform. The ref map names it ``<group node>/*``, a rest no part has (a part's holds no ``/``, or is
that and ``/F<i>``), so a part's refs are the same in a group and out of one, and the scene's controls on a group's
ref act on all of its parts. A click still lands on a part, the nearest node the map names.
"""

import hashlib
import json
import re
import struct
from collections.abc import Iterable
from typing import Any

import numpy as np

from .tess import _posed as posed
from .tess import _rotation as rotation

# The longest node name, in characters.
LONGEST = 60
# The most ranges the app takes of one map. Past them a face is picked as its part.
MOST_RANGES = 100_000
# The app's limits for an alias of the ref map: the rests one leads to, the aliases a map has, and the longest rest.
MOST_LEAD = 64
MOST_ALIASES = 2000
LONGEST_REST = 198

# All that JavaScript's \s matches, and "/", which parts the levels of a ref. Python's ``isspace`` is another set: it
# leaves out U+FEFF and takes in U+001C to U+001F and U+0085.
_NOT_OF_A_NAME = re.compile("[/\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]")

_FLOAT, _UINT = 5126, 5125
_VERTICES, _INDICES = 34962, 34963
_LINES = 1
def _material(factor: list[float]) -> dict[str, Any]:
    # Not a metal: with no map of the room around it, a metal is drawn black.
    return {"pbrMetallicRoughness": {"baseColorFactor": factor, "metallicFactor": 0, "roughnessFactor": 0.7}}


# The edges', as glTF's linear factors: dark, whatever colour the faces are. Theirs follow it.
_EDGES = _material([0.03, 0.04, 0.05, 1])


def _linear(colour: str) -> list[float]:
    """The linear factors glTF takes of an sRGB ``#rrggbb``."""
    channels = (int(colour[at : at + 2], 16) / 255 for at in (1, 3, 5))
    return [*(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in channels), 1]


def _runs(coloured: list[str | None], per_face: list[int]) -> list[tuple[str | None, int, int]]:
    """The triangles of faces that follow each other in one colour: (colour, from, to). The triangles stay in the order
    of the faces, which the ref map counts them in."""
    runs: list[tuple[str | None, int, int]] = []
    start = 0
    for colour, count in zip(coloured, per_face, strict=True):
        if not count:
            continue
        if runs and runs[-1][0] == colour:
            runs[-1] = (colour, runs[-1][1], start + count)
        else:
            runs.append((colour, start, start + count))
        start += count
    return runs


def node_names(names: Iterable[Any]) -> dict[Any, str]:
    """The node name of each of the model's part names: the one rule for them.

    A node name is the rest of a ref, or the start of one: each white space character and each ``/`` becomes ``-``, an
    empty name ``part``, and it is cut to ``LONGEST`` characters. One that is taken gets ``-2``, then ``-3`` and so on,
    the first that is free, cut further so that the whole is no longer. A name told twice keeps its first node name.
    """
    told: dict[Any, str] = {}
    taken: set[str] = set()
    for name in names:
        if name in told:
            continue
        plain = (_NOT_OF_A_NAME.sub("-", str(name)) or "part")[:LONGEST]
        node, number = plain, 1
        while node in taken:
            number += 1
            suffix = f"-{number}"
            node = plain[: LONGEST - len(suffix)] + suffix
        taken.add(node)
        told[name] = node
    return told


def drawn_groups(scene: dict[str, Any], groups: Iterable[dict[str, Any]]) -> list[dict[str, Any]]:
    """The groups of the model's ``groups(p)`` that the drawn layout has parts of, as the drawing has them.

    ``groups`` is each group's ``name`` and its ``parts``, by node name. Each result has the group's ``name``, its
    ``node`` (the name by the node rule, cut and made apart from the other groups' as parts' are), its ``ref``, the rest
    of its ref (``<node>/*``) and its ``parts``: those the layout has, in the order the layout has them. A group with
    none of them there is not drawn.

    The rest of a group's ref has a form no part's can have: a part's is its node name, which holds no ``/``, or that
    and ``/F<number>``, and a group's is its node name and ``/*``.
    """
    groups = list(groups)
    layout = scene["layouts"][0] if scene["layouts"] else None
    drawn = [part["name"] for part in scene["parts"] if part["layout"] == layout]
    told = []
    nodes = node_names(group["name"] for group in groups)
    for group in groups:
        parts = [name for name in drawn if name in group["parts"]]
        if parts:
            told.append({"name": group["name"], "node": nodes[group["name"]], "ref": f"{nodes[group['name']]}/*", "parts": parts})
    return told


def tag_aliases(tagged: list[tuple[str, dict[str, Any]]], ranged: dict[str, set[int]]) -> dict[str, list[str]]:
    """The ref map's aliases for the model's tags: ``<node>/@<tag>`` leads to the faces of the tag that the map names
    (``ranged``: the faces of each node that have a range), in the order the model gave them, at most ``MOST_LEAD`` of
    them. A tag with no such face (edges only, or every face past the map's limit) has no alias, nor has one whose
    rest the app would not take; at most ``MOST_ALIASES`` are made. ``tagged`` is each part's node name and its tags,
    in the order they are drawn."""
    aliases: dict[str, list[str]] = {}
    for node, tags in tagged:
        for tag, named in tags.items():
            alias = f"{node}/@{tag}"
            leads = [f"{node}/F{n}" for n in named.get("faces", []) if n in ranged.get(node, ())][:MOST_LEAD]
            if leads and len(alias) <= LONGEST_REST and len(aliases) < MOST_ALIASES:
                aliases[alias] = leads
    return aliases


def of_scene(
    scene: dict[str, Any], blob: bytes, groups: Iterable[dict[str, Any]] = ()
) -> tuple[bytes, dict[str, Any], str]:
    """The glTF binary of a built scene (``tess.build_scene``), its ref map, and the layout they are of.

    ``groups`` is the model's, as ``drawn_groups`` takes it: each drawn one is a node named by its ``ref``, which has
    the nodes of its parts under it and no mesh of its own, and which the ref map names. A part's node and its refs
    are what they would be with no groups."""
    layout = scene["layouts"][0]
    held = {part: group for group in drawn_groups(scene, groups) for part in group["parts"]}
    binary = bytearray()
    views: list[dict[str, Any]] = []
    accessors: list[dict[str, Any]] = []
    nodes: list[dict[str, Any]] = []
    meshes: list[dict[str, Any]] = []
    refs: dict[str, Any] = {"format": 1, "nodes": {}, "ranges": []}
    materials = [_EDGES]
    numbers: dict[str, int] = {}
    by_part: dict[str, int] = {}
    # The faces of each node that the map names, and the parts the model tagged: what its tags' aliases are made of.
    ranged: dict[str, set[int]] = {}
    tagged: list[tuple[str, dict[str, Any]]] = []

    def material(colour: str) -> int:
        if colour not in numbers:
            numbers[colour] = len(materials)
            materials.append(_material(_linear(colour)))
        return numbers[colour]

    def add(values: np.ndarray, target: int, bounds: bool = False) -> int:
        """Put an array in the binary chunk, which stays on 4 bytes, and return the accessor that reads it."""
        data = values.tobytes()
        views.append({"buffer": 0, "byteOffset": len(binary), "byteLength": len(data), "target": target})
        binary.extend(data)
        accessor: dict[str, Any] = {"bufferView": len(views) - 1, "count": len(values)}
        accessor["componentType"] = _FLOAT if values.dtype.kind == "f" else _UINT
        accessor["type"] = "VEC3" if values.ndim == 2 else "SCALAR"
        if bounds:
            accessor["min"] = values.min(axis=0).tolist()
            accessor["max"] = values.max(axis=0).tolist()
        accessors.append(accessor)
        return len(accessors) - 1

    for part in (p for p in scene["parts"] if p["layout"] == layout):
        name, mesh = part["name"], part["mesh"]
        t, q = part["loc"]["t"], part["loc"]["q"]

        def read(key: str, dtype: str, mesh: dict[str, Any] = mesh) -> np.ndarray:
            buf = mesh[key]
            return np.frombuffer(blob, dtype, buf["length"] // 4, buf["offset"])

        def points(key: str) -> np.ndarray:
            return posed(read(key, "<f4").reshape(-1, 3), t, q).astype("<f4")

        primitives = []
        indices = read("triangles", "<u4")
        if len(indices):
            normals = (read("normals", "<f4").reshape(-1, 3).astype(np.float64) @ rotation(q).T).astype("<f4")
            attributes = {"POSITION": add(points("vertices"), _VERTICES, bounds=True), "NORMAL": add(normals, _VERTICES)}
            per_face = read("trianglesPerFace", "<u4").tolist()
            # One primitive for each run of one colour, over the same vertices.
            for colour, low, high in _runs(part["faceColours"], per_face):
                primitives.append({"attributes": attributes, "indices": add(indices[3 * low : 3 * high], _INDICES), "material": material(colour)})
        ends = points("edges")
        if len(ends):
            attributes = {"POSITION": add(ends, _VERTICES, bounds=True)}
            primitives.append({"attributes": attributes, "mode": _LINES, "material": 0})
        refs["nodes"][name] = name
        start = 0
        for face, count in enumerate(read("trianglesPerFace", "<u4").tolist()):
            # A face of no triangle has none to be picked by.
            if count and len(refs["ranges"]) < MOST_RANGES:
                refs["ranges"].append({"node": name, "from": start, "to": start + count, "ref": f"{name}/F{face}"})
                ranged.setdefault(name, set()).add(face)
            start += count
        if part.get("tags"):
            tagged.append((name, part["tags"]))
        node: dict[str, Any] = {"name": name}
        if primitives:
            node["mesh"] = len(meshes)
            meshes.append({"primitives": primitives})
        by_part[name] = len(nodes)
        nodes.append(node)

    # The nodes the scene starts from: a part in no group, and each group where its first part is.
    roots: list[int] = []
    made: dict[str, int] = {}
    for name, at in by_part.items():
        if name not in held:
            roots.append(at)
            continue
        group = held[name]
        if group["ref"] not in made:
            made[group["ref"]] = len(nodes)
            roots.append(len(nodes))
            nodes.append({"name": group["ref"], "children": [by_part[part] for part in group["parts"]]})
            refs["nodes"][group["ref"]] = group["ref"]
    aliases = tag_aliases(tagged, ranged)
    if aliases:
        refs["aliases"] = aliases

    document: dict[str, Any] = {
        "asset": {"version": "2.0", "generator": "torno"},
        "scene": 0,
        "scenes": [{"nodes": roots}],
        "nodes": nodes,
        "meshes": meshes,
        "materials": materials,
        "accessors": accessors,
        "bufferViews": views,
        "buffers": [{"byteLength": len(binary)}],
    }
    chunks = _chunk(b"JSON", json.dumps(document, separators=(",", ":"), allow_nan=False).encode(), b" ")
    chunks += _chunk(b"BIN\0", bytes(binary), b"\0")
    return struct.pack("<4sII", b"glTF", 2, 12 + len(chunks)) + chunks, refs, layout


def of_layout(scene: dict[str, Any], blob: bytes, layout: str) -> bytes:
    """The glTF binary of one layout of a built scene, to be looked at and nothing else: no ref map, and no group.

    Each part is a node named its node name, with its pose as the node's own translation and rotation, and the mesh of
    the solid it is: parts of one solid (the same ``hash``, a part placed twice, a screw of eight) share the one mesh,
    which is as the format lets a layout hold what is the same part moved. Everything is in millimetres, Z up, in the
    item's frame, in the colours of the build."""
    binary = bytearray()
    views: list[dict[str, Any]] = []
    accessors: list[dict[str, Any]] = []
    nodes: list[dict[str, Any]] = []
    meshes: list[dict[str, Any]] = []
    materials = [_EDGES]
    numbers: dict[str, int] = {}
    shared: dict[str, int] = {}

    def material(colour: str) -> int:
        if colour not in numbers:
            numbers[colour] = len(materials)
            materials.append(_material(_linear(colour)))
        return numbers[colour]

    held: dict[tuple[bytes, int, str], int] = {}

    def add(values: np.ndarray, target: int, bounds: bool = False) -> int:
        """Put an array in the binary chunk and return the accessor that reads it; an array that is already there, as
        the vertices of a solid placed twice are, is not put in again."""
        data = values.tobytes()
        known = (hashlib.sha256(data).digest(), target, str(values.shape))
        if known in held:
            return held[known]
        views.append({"buffer": 0, "byteOffset": len(binary), "byteLength": len(data), "target": target})
        binary.extend(data)
        accessor: dict[str, Any] = {"bufferView": len(views) - 1, "count": len(values)}
        accessor["componentType"] = _FLOAT if values.dtype.kind == "f" else _UINT
        accessor["type"] = "VEC3" if values.ndim == 2 else "SCALAR"
        if bounds:
            accessor["min"] = values.min(axis=0).tolist()
            accessor["max"] = values.max(axis=0).tolist()
        accessors.append(accessor)
        held[known] = len(accessors) - 1
        return held[known]

    def mesh_of(part: dict[str, Any]) -> int | None:
        """The mesh of the part's solid; None of a part with nothing to draw. What two parts of one solid draw with
        (their vertices, their normals, their edges) is in the file once, and a mesh that is the same is one."""
        mesh = part["mesh"]

        def read(name: str, dtype: str) -> np.ndarray:
            buf = mesh[name]
            return np.frombuffer(blob, dtype, buf["length"] // 4, buf["offset"])

        primitives = []
        indices = read("triangles", "<u4")
        if len(indices):
            attributes = {"POSITION": add(read("vertices", "<f4").reshape(-1, 3), _VERTICES, bounds=True), "NORMAL": add(read("normals", "<f4").reshape(-1, 3), _VERTICES)}
            per_face = read("trianglesPerFace", "<u4").tolist()
            for colour, low, high in _runs(part["faceColours"], per_face):
                primitives.append({"attributes": attributes, "indices": add(indices[3 * low : 3 * high], _INDICES), "material": material(colour)})
        ends = read("edges", "<f4").reshape(-1, 3)
        if len(ends):
            primitives.append({"attributes": {"POSITION": add(ends, _VERTICES, bounds=True)}, "mode": _LINES, "material": 0})
        if not primitives:
            return None
        key = json.dumps(primitives, sort_keys=True)
        if key not in shared:
            meshes.append({"primitives": primitives})
            shared[key] = len(meshes) - 1
        return shared[key]

    for part in (p for p in scene["parts"] if p["layout"] == layout):
        node: dict[str, Any] = {"name": part["name"]}
        mesh = mesh_of(part)
        if mesh is not None:
            node["mesh"] = mesh
        t, q = part["loc"]["t"], part["loc"]["q"]
        if any(t):
            node["translation"] = t
        if any(q[:3]):
            node["rotation"] = q
        nodes.append(node)

    document: dict[str, Any] = {
        "asset": {"version": "2.0", "generator": "torno"},
        "scene": 0,
        "scenes": [{"nodes": list(range(len(nodes)))}],
        "nodes": nodes,
        "meshes": meshes,
        "materials": materials,
        "accessors": accessors,
        "bufferViews": views,
        "buffers": [{"byteLength": len(binary)}],
    }
    chunks = _chunk(b"JSON", json.dumps(document, separators=(",", ":"), allow_nan=False).encode(), b" ")
    chunks += _chunk(b"BIN\0", bytes(binary), b"\0")
    return struct.pack("<4sII", b"glTF", 2, 12 + len(chunks)) + chunks


def _chunk(kind: bytes, data: bytes, fill: bytes) -> bytes:
    """A chunk of a glTF binary: its length, its type, and its data padded to 4 bytes."""
    data += fill * (-len(data) % 4)
    return struct.pack("<I4s", len(data), kind) + data
