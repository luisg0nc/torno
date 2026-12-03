"""The ``.glb`` and the ref map a build makes, and the names its parts go by."""

import json
import re
import struct
from pathlib import Path

import numpy as np
import pytest
from build123d import Face, Vertex

from kclient import Kernel
from torno_kernel import colours, glb, topo
from torno_kernel.loader import load_scene
from torno_kernel.tess import build_scene

# The stand-in kernel serves these two files: they are this module's own work on its cube.
STAND_IN = Path(__file__).parents[2] / "test"

# All that JavaScript's \s matches, which is what a ref's rest may not hold.
JS_SPACE = re.compile("[\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]")


def parse(data: bytes) -> tuple[dict, bytes]:
    """The JSON and the binary chunk of a binary glTF, held to the format."""
    magic, version, total = struct.unpack_from("<4sII", data)
    assert (magic, version, total) == (b"glTF", 2, len(data))
    length, kind = struct.unpack_from("<I4s", data, 12)
    assert kind == b"JSON" and length % 4 == 0
    document = json.loads(data[20 : 20 + length].decode("utf-8"))
    rest = 20 + length
    binary_length, binary_kind = struct.unpack_from("<I4s", data, rest)
    assert binary_kind == b"BIN\0" and binary_length % 4 == 0
    binary = data[rest + 8 : rest + 8 + binary_length]
    assert rest + 8 + binary_length == len(data)
    assert document["asset"]["version"] == "2.0"
    assert document["buffers"][0]["byteLength"] <= len(binary)
    for view in document["bufferViews"]:
        assert view["byteOffset"] % 4 == 0
        assert view["byteOffset"] + view["byteLength"] <= document["buffers"][0]["byteLength"]
    return document, binary


def array(document: dict, binary: bytes, index: int) -> np.ndarray:
    accessor = document["accessors"][index]
    view = document["bufferViews"][accessor["bufferView"]]
    dtype = {5126: "<f4", 5125: "<u4"}[accessor["componentType"]]
    width = {"VEC3": 3, "SCALAR": 1}[accessor["type"]]
    values = np.frombuffer(binary, dtype, accessor["count"] * width, view["byteOffset"])
    return values.reshape(-1, width) if width > 1 else values


def primitives(document: dict, name: str) -> tuple[dict, dict]:
    """The triangles and the lines of the node of this name."""
    [node] = [n for n in document["nodes"] if n["name"] == name]
    triangles, lines = document["meshes"][node["mesh"]]["primitives"]
    assert (triangles.get("mode", 4), lines["mode"]) == (4, 1)
    return triangles, lines


def built(ws: Path, folder: str, model: str):
    scene, blob, shapes = build_scene(load_scene(ws / folder, model), model)
    data, refs, layout = glb.of_scene(scene, blob)
    return scene, blob, shapes, data, refs, layout


MODELS = [("bracket", "bracket.py"), ("makers", "makers.py"), ("spread", "spread.py"), ("measures", "measures.py")]


@pytest.mark.parametrize("folder,model", MODELS)
def test_one_node_per_part_of_the_first_layout_with_its_faces_and_edges(ws, folder, model):
    scene, _, _, data, refs, layout = built(ws, folder, model)
    document, _ = parse(data)
    names = [p["name"] for p in scene["parts"] if p["layout"] == layout]
    assert layout == scene["layouts"][0]
    assert [n["name"] for n in document["nodes"]] == names
    assert document["scenes"][document["scene"]]["nodes"] == list(range(len(names)))
    assert refs["format"] == 1
    assert refs["nodes"] == {name: name for name in names}
    for name in names:
        primitives(document, name)
    # As the app's check of a scene holds it: every node the map names is a node of the file.
    assert {r["node"] for r in refs["ranges"]} | set(refs["nodes"]) <= {n["name"] for n in document["nodes"]}


@pytest.mark.parametrize("folder,model", MODELS)
def test_the_ranges_are_the_faces_in_the_order_of_topo(ws, folder, model):
    scene, _, shapes, data, refs, layout = built(ws, folder, model)
    document, binary = parse(data)
    for p in (p for p in scene["parts"] if p["layout"] == layout):
        triangles, _ = primitives(document, p["name"])
        positions = array(document, binary, triangles["attributes"]["POSITION"])
        indices = array(document, binary, triangles["indices"]).reshape(-1, 3)
        assert len(array(document, binary, triangles["attributes"]["NORMAL"])) == len(positions)
        own = [r for r in refs["ranges"] if r["node"] == p["name"]]
        faces = topo.faces(shapes[p["key"]])
        assert [r["ref"] for r in own] == [f"{p['name']}/F{i}" for i in range(len(faces))]
        # One after another, and all of the mesh.
        assert [r["from"] for r in own] == [0, *(r["to"] for r in own[:-1])]
        assert own[-1]["to"] == len(indices) == p["triangleCount"]
        for r, face in zip(own, faces, strict=True):
            for corner in np.unique(indices[r["from"] : r["to"]])[:6]:
                at = Vertex(*(float(v) for v in positions[corner]))
                assert Face(face).distance_to(at) < 1e-3, f"{r['ref']} has a corner off its face"


def test_the_edges_are_lines_and_both_are_in_the_items_frame(ws):
    scene, blob, _, data, _, layout = built(ws, "bracket", "bracket.py")
    document, binary = parse(data)
    for p in (p for p in scene["parts"] if p["layout"] == layout):
        triangles, lines = primitives(document, p["name"])
        segments = np.frombuffer(blob, "<u4", p["mesh"]["segmentsPerEdge"]["length"] // 4, p["mesh"]["segmentsPerEdge"]["offset"])
        ends = array(document, binary, lines["attributes"]["POSITION"])
        assert "indices" not in lines
        assert len(ends) == 2 * segments.sum()
        positions = array(document, binary, triangles["attributes"]["POSITION"])
        # Millimetres, Z up, posed: the box the scene tells, with no transform left on the node.
        for points in (positions, ends):
            assert points.min(axis=0) == pytest.approx(p["bbox"]["min"], abs=0.1)
            assert points.max(axis=0) == pytest.approx(p["bbox"]["max"], abs=0.1)
        accessor = document["accessors"][triangles["attributes"]["POSITION"]]
        assert accessor["min"] == pytest.approx(positions.min(axis=0).tolist())
        assert accessor["max"] == pytest.approx(positions.max(axis=0).tolist())
    assert all(set(n) == {"name", "mesh"} for n in document["nodes"])
    assert all(m["pbrMetallicRoughness"]["metallicFactor"] == 0 for m in document["materials"])


def test_a_map_of_more_ranges_than_the_app_takes_leaves_the_rest_to_their_node(ws, monkeypatch):
    monkeypatch.setattr(glb, "MOST_RANGES", 4)
    _, _, _, _, refs, _ = built(ws, "bracket", "bracket.py")
    assert len(refs["ranges"]) == 4
    assert set(refs["nodes"]) == {"base", "post"}


@pytest.mark.parametrize(
    "names,expected",
    [
        (["top lid\tof\ufeffit"], ["top-lid-of-it"]),
        (["in/out", "a\u00a0b\u2003c\u3000d"], ["in-out", "a-b-c-d"]),
        # What Python calls a space and JavaScript does not stays.
        (["a\x85b\x1cc"], ["a\x85b\x1cc"]),
        (["n" * 70], ["n" * 60]),
        (["n" * 70, "n" * 61, "n" * 60], ["n" * 60, "n" * 58 + "-2", "n" * 58 + "-3"]),
        ([""], ["part"]),
        (["", "part"], ["part", "part-2"]),
        (["a-b-2", "a b", "a/b"], ["a-b-2", "a-b", "a-b-3"]),
    ],
)
def test_a_node_name_by_one_rule(names, expected):
    assert list(glb.node_names(names).values()) == expected


def test_a_name_that_is_no_text_is_taken_as_its_text():
    assert glb.node_names([7, "7"]) == {7: "7", "7": "7-2"}


def test_every_space_of_javascript_is_replaced_and_nothing_else():
    every = [chr(c) for c in range(0x10000) if JS_SPACE.fullmatch(chr(c))]
    assert len(every) == 25
    for one in every:
        assert glb.node_names([f"a{one}b"])[f"a{one}b"] == "a-b"


@pytest.fixture
def kernel():
    k = Kernel()
    yield k
    k.close()


def test_the_build_replies_with_the_glb_the_map_and_names_that_every_query_takes(kernel, ws):
    reply, blob = kernel.build(ws / "names", "names.py", timeout=60)
    assert reply["ok"], reply
    scene = reply["scene"]
    buf = scene["glb"]
    document, _ = parse(blob[buf["offset"] : buf["offset"] + buf["length"]])
    expected = ["top-lid-of-it", "in-out", "n" * 60, "n" * 58 + "-2", "part", "a-b-2", "a-b", "a-b-3"]
    assert [n["name"] for n in document["nodes"]] == expected
    assert [p["name"] for p in scene["parts"] if p["layout"] == "assembly"] == expected
    # The other layout calls each of its parts the same.
    assert [p["key"] for p in scene["parts"] if p["layout"] == "print"] == ["print:a-b-3", "print:in-out"]
    assert scene["layout"] == "assembly"
    refs = scene["refMap"]
    every = [*refs["nodes"].values(), *(r["ref"] for r in refs["ranges"])]
    assert len(every) == 8 + 8 * 6
    for ref in every:
        assert len(ref) <= 70 and not JS_SPACE.search(ref)
        told = kernel.describe(ws / "names", f"assembly:{ref}")
        assert told["ok"], (ref, told)
        assert told["result"]["descriptor"]
    edge = kernel.describe(ws / "names", "assembly:a-b-3/E0")
    assert edge["ok"], edge
    measured = kernel.query(ws / "names", "measure", {"kind": "volume", "a": {"ref": "assembly:in-out"}})
    assert measured["ok"], measured


def cube() -> tuple[dict, bytes]:
    """The stand-in kernel's cube as a scene: 20 mm about the origin, faces -X, +X, -Y, +Y, -Z, +Z, 12 edges."""
    corners = [(x, y, z) for x in (-10, 10) for y in (-10, 10) for z in (-10, 10)]
    quads = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]
    normals = [(-1, 0, 0), (1, 0, 0), (0, -1, 0), (0, 1, 0), (0, 0, -1), (0, 0, 1)]
    ends = [(a, b) for a in range(8) for b in range(a + 1, 8) if sum(p != q for p, q in zip(corners[a], corners[b])) == 1]
    arrays = {
        "vertices": np.array([corners[i] for quad in quads for i in quad], "<f4"),
        "normals": np.array([n for n in normals for _ in range(4)], "<f4"),
        "triangles": np.array([[4 * f + i for i in (0, 1, 2, 0, 2, 3)] for f in range(6)], "<u4"),
        "edges": np.array([[corners[a], corners[b]] for a, b in ends], "<f4"),
        "trianglesPerFace": np.full(6, 2, "<u4"),
    }
    blob, mesh = bytearray(), {}
    for name, values in arrays.items():
        data = values.tobytes()
        mesh[name] = {"offset": len(blob), "length": len(data)}
        blob += data
    part = {"name": "placeholder", "layout": "assembly", "loc": {"t": [0, 0, 0], "q": [0, 0, 0, 1]}, "mesh": mesh}
    # As a build colours a model's one part that it gives none.
    part["faceColours"] = [colours.PALETTE[0]] * 6
    return {"layouts": ["assembly"], "parts": [part]}, bytes(blob)


def test_the_stand_in_kernels_cube_is_what_this_module_writes_of_it():
    data, refs, _ = glb.of_scene(*cube())
    text = json.dumps(refs, indent=2) + "\n"
    assert data == (STAND_IN / "placeholder.glb").read_bytes()
    assert text == (STAND_IN / "placeholder.refs.json").read_text()


# Groups of parts (``groups(p)``): a node of the .glb for each, with its parts under it.

# What a part's rest may be, and what a group's is: no string is both.
PART_REST = re.compile(r"[^/\s]+(/F\d+)?")
GROUP_REST = re.compile(r"[^/\s]+/\*")


def grouped(ws: Path, groups: list[dict] | None = None):
    """The ``grouped`` fixture drawn, with its model's groups as the worker hands them over (parts by node name)."""
    from torno_kernel.loader import load_model

    layouts, _, made, _ = load_model(ws / "grouped", "grouped.py")
    scene, blob, _ = build_scene(layouts, "grouped.py")
    members = made if groups is None else groups
    return scene, blob, *glb.of_scene(scene, blob, members), glb.drawn_groups(scene, members)


def test_a_group_is_a_node_with_its_parts_under_it(ws):
    scene, _, data, refs, layout, told = grouped(ws)
    document, _ = parse(data)
    nodes = document["nodes"]
    by_name = {n["name"]: i for i, n in enumerate(nodes)}
    assert sorted(by_name) == sorted(["flat-a", "flat-b", "tall-a", "key", "flat/*", "tall/*"])
    assert [nodes[i]["name"] for i in nodes[by_name["flat/*"]]["children"]] == ["flat-a", "flat-b"]
    assert [nodes[i]["name"] for i in nodes[by_name["tall/*"]]["children"]] == ["tall-a"]
    # The scene's roots are the groups and the part in none, at the place of the first part of each.
    assert [nodes[i]["name"] for i in document["scenes"][0]["nodes"]] == ["flat/*", "tall/*", "key"]
    # A group has no mesh and no transform of its own: its parts are posed in the item's frame.
    assert "mesh" not in nodes[by_name["flat/*"]] and "matrix" not in nodes[by_name["flat/*"]]
    assert refs["nodes"]["flat/*"] == "flat/*" and refs["nodes"]["tall/*"] == "tall/*"
    assert told == [
        {"name": "flat", "node": "flat", "ref": "flat/*", "parts": ["flat-a", "flat-b"]},
        {"name": "tall", "node": "tall", "ref": "tall/*", "parts": ["tall-a"]},
    ]


def test_a_part_has_the_same_ref_in_a_group_and_out_of_one(ws):
    _, _, _, in_group, _, _ = grouped(ws)
    _, _, _, out_of_group, _, _ = grouped(ws, [])
    part_nodes = {k: v for k, v in in_group["nodes"].items() if not GROUP_REST.fullmatch(v)}
    assert part_nodes == out_of_group["nodes"]
    assert in_group["ranges"] == out_of_group["ranges"]


def test_a_groups_ref_has_a_form_no_parts_can_have(ws):
    _, _, _, refs, _, _ = grouped(ws)
    rests = list(refs["nodes"].values()) + [r["ref"] for r in refs["ranges"]]
    groups = [r for r in rests if GROUP_REST.fullmatch(r)]
    assert sorted(groups) == ["flat/*", "tall/*"]
    assert all(PART_REST.fullmatch(r) for r in rests if r not in groups)
    # Whatever the parts are called, none of their rests can be a group's: a face is /F<number>, a node has no "/".
    for awkward in ["flat", "a b", "F1", "*", "x/*", ""]:
        assert not GROUP_REST.fullmatch(glb.node_names([awkward])[awkward])
        assert not GROUP_REST.fullmatch(glb.node_names([awkward])[awkward] + "/F0")


def test_group_names_become_nodes_by_one_rule_among_themselves(ws):
    scene, blob, *_ = grouped(ws)
    members = [
        {"name": "front panel", "parts": ["flat-a"]},
        {"name": "front-panel", "parts": ["flat-b"]},
        {"name": "in none", "parts": []},
        {"name": "not drawn", "parts": ["no-such-part"]},
    ]
    told = glb.drawn_groups(scene, members)
    assert [(g["name"], g["ref"]) for g in told] == [("front panel", "front-panel/*"), ("front-panel", "front-panel-2/*")]
    document, _ = parse(glb.of_scene(scene, blob, members)[0])
    assert [n["name"] for n in document["nodes"] if n["name"].endswith("/*")] == ["front-panel/*", "front-panel-2/*"]


def test_no_groups_is_the_glb_as_it_was(ws):
    scene, blob, *_ = grouped(ws)
    assert glb.of_scene(scene, blob)[0] == glb.of_scene(scene, blob, [])[0]
