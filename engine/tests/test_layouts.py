"""The engine's other layouts: the ``.glb`` each layout after the first is drawn as, looking only.

A model has the layouts its conventions give (``assembly`` and ``printables``). The engine draws any layout a scene has,
so the tests hand it a scene with two more, made here and not by the model."""

import numpy as np
import pytest
from build123d import Pos

from torno_kernel import glb
from torno_kernel.loader import load_model, load_scene
from torno_kernel.tess import build_scene

from test_glb import array, parse


def more(ws):
    """The layouts of the fixture's model, and two more that no model names: the parts lifted apart, and the plate alone."""
    layouts, _, _, _ = load_model(ws / "layouts", "layouts.py")
    plate = layouts["assembly"]["plate"]
    layouts["exploded"] = {name: Pos(0, 0, 10 * i) * shape for i, (name, shape) in enumerate(layouts["assembly"].items())}
    layouts["cut-away"] = {"plate": plate}
    return layouts


def test_a_model_has_the_layouts_its_conventions_give_and_no_others(ws):
    assert list(load_scene(ws / "layouts", "layouts.py")) == ["assembly", "print"]
    assert list(load_scene(ws / "bracket", "bracket.py")) == ["assembly", "print"]


def test_a_function_named_layouts_in_a_model_is_no_part_of_the_contract(ws, tmp_path):
    (tmp_path / "m.py").write_text(
        (ws / "layouts" / "layouts.py").read_text() + "\n\ndef layouts(p):\n    raise RuntimeError('never called')\n"
    )
    assert list(load_scene(tmp_path, "m.py")) == ["assembly", "print"]


def boxes(document, binary):
    """The box of each node's triangles where its translation puts them (no node here is turned)."""
    told = []
    for node in document["nodes"]:
        mesh = document["meshes"][node["mesh"]]
        triangles = next(p for p in mesh["primitives"] if p.get("mode", 4) == 4)
        points = array(document, binary, triangles["attributes"]["POSITION"]) + np.array(node.get("translation", [0, 0, 0]))
        told.append((points.min(axis=0), points.max(axis=0)))
    return told


def built(ws):
    scene, blob, _ = build_scene(more(ws), "layouts.py")
    return scene, blob


def test_each_layout_after_the_first_is_a_glb_of_its_parts_where_it_has_them(ws):
    scene, blob = built(ws)
    data = glb.of_layout(scene, blob, "exploded")
    document, binary = parse(data)
    assert [node["name"] for node in document["nodes"]] == ["plate", "pin-a", "pin-b"]
    # Each part where the layout poses it, by its node's own transform: the pins of the assembly are 12 mm high, on
    # the plate's 4, and the layout lifts the second by 10 and the third by 20.
    assert [box[0][2] for box in boxes(document, binary)] == pytest.approx([-2, 12, 22], abs=1e-3)
    assert document["scenes"][document["scene"]]["nodes"] == [0, 1, 2]
    # No ref map: looking only.
    assert all("extras" not in node for node in document["nodes"])


def test_a_part_that_is_the_same_solid_moved_shares_its_mesh_in_a_layout(ws):
    scene, blob = built(ws)
    document, binary = parse(glb.of_layout(scene, blob, "exploded"))
    meshes = {node["name"]: document["meshes"][node["mesh"]] for node in document["nodes"]}
    # pin-a and pin-b are one cylinder, in two places and two colours: what each draws with is in the file once.
    [a, b] = [meshes[name]["primitives"] for name in ("pin-a", "pin-b")]
    for one, other in zip(a, b, strict=True):
        assert one["attributes"] == other["attributes"]
        assert one.get("indices") == other.get("indices")
    assert a[0]["material"] != b[0]["material"]
    # The three parts have three meshes, and the file holds two cylinders' arrays fewer than it would without.
    assert len(document["meshes"]) == 3
    assert len(binary) < sum(
        scene_part["mesh"][key]["length"] for scene_part in scene["parts"] if scene_part["layout"] == "exploded" for key in ("vertices", "normals", "triangles", "edges")
    )


def test_a_part_of_one_solid_and_one_colour_twice_is_one_mesh(ws):
    scene, blob = built(ws)
    pins = [p for p in scene["parts"] if p["layout"] == "exploded" and p["name"].startswith("pin")]
    for p in pins:
        p["faceColours"] = ["#aaaaaa"] * len(p["faceColours"])
    document, _ = parse(glb.of_layout(scene, blob, "exploded"))
    meshes = {node["name"]: node["mesh"] for node in document["nodes"]}
    assert meshes["pin-a"] == meshes["pin-b"]


def test_a_layout_glb_draws_the_same_solids_the_first_layout_does(ws):
    scene, blob = built(ws)
    document, binary = parse(glb.of_layout(scene, blob, "cut-away"))
    [node] = document["nodes"]
    mesh = document["meshes"][node["mesh"]]
    [(low, high)] = boxes(document, binary)
    assert low == pytest.approx([-20, -15, -2], abs=1e-3)
    assert high == pytest.approx([20, 15, 2], abs=1e-3)


def test_the_build_tells_where_each_layout_glb_lies_in_its_blob_but_the_print_layouts(ws):
    from torno_kernel import worker

    scene, blob = built(ws)
    drawn = worker._drawn(scene, blob, [])
    assert sorted(scene["layoutGlbs"]) == ["cut-away", "exploded"]
    for where in scene["layoutGlbs"].values():
        piece = drawn[where["offset"] : where["offset"] + where["length"]]
        assert piece[:4] == b"glTF"
    assert scene["layoutProblems"] == {}


def test_a_layout_with_a_part_that_cannot_be_drawn_is_a_problem_in_words_and_the_others_are_drawn(ws, monkeypatch):
    from torno_kernel import worker

    scene, blob = built(ws)
    real = glb.of_layout

    def refusing(scene, blob, layout):
        if layout == "exploded":
            raise ValueError("a part has no mesh")
        return real(scene, blob, layout)

    monkeypatch.setattr(glb, "of_layout", refusing)
    worker._drawn(scene, blob, [])
    assert sorted(scene["layoutGlbs"]) == ["cut-away"]
    assert scene["layoutProblems"] == {"exploded": "a part has no mesh"}
