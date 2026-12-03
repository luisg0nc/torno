"""``laid_out``: the print layout as it lies on the bed, a second ``.glb`` of a build for the app's scene."""

import numpy as np
import pytest
from build123d import Box, Color, Location, Pos, Rot

from torno_kernel import queries
from torno_kernel.tess import build_scene

from test_glb import array, parse, primitives


def built(layouts):
    kept = {}
    scene, blob, shapes = build_scene(layouts, "m.py", kept)
    return scene, blob, shapes, kept


def asked(layouts, **args):
    _, _, shapes, kept = built(layouts)
    told = queries.run(shapes, "laid_out", {"downs": {}, "bed": None, **args}, kept)
    return (told.result, told.blob) if isinstance(told, queries.WithBlob) else (told, b"")


def boxes(data):
    """The box of each node's triangles, by its name, in the order of the nodes."""
    document, binary = parse(data)
    told = {}
    for node in document["nodes"]:
        at = positions(document, binary, node["name"])
        told[node["name"]] = (at.min(axis=0), at.max(axis=0))
    return told


def positions(document, binary, name):
    """The vertices of a node's faces, of every colour it has."""
    [node] = [n for n in document["nodes"] if n["name"] == name]
    first = document["meshes"][node["mesh"]]["primitives"][0]
    return array(document, binary, first["attributes"]["POSITION"])


def sizes(box):
    return list(np.round(box[1] - box[0], 3))


def lidded():
    """A lid drawn on top of its tub, and the two as the model prints them: the lid turned over, both at the origin."""
    tub, lid = Box(60, 40, 30), Box(60, 40, 2) + Pos(0, 0, -2) * Box(50, 30, 2)
    return {
        "assembly": {"tub": tub, "lid": lid.moved(Location((0, 0, 17)))},
        "print": {"tub": tub, "lid": Rot(180, 0, 0) * lid},
    }


def test_each_piece_lies_on_the_bed_apart_from_the_others_about_the_origin():
    told, data = asked(lidded(), bed=[256, 256])
    assert told["pieces"] == ["tub", "lid"]
    at = boxes(data)
    assert list(at) == ["tub", "lid"]
    for low, _ in at.values():
        assert abs(low[2]) < 1e-3
    # In a row along X, ten millimetres apart, the whole of it about the origin.
    assert abs(at["lid"][0][0] - at["tub"][1][0] - 10) < 1e-3
    for axis in (0, 1):
        low = min(box[0][axis] for box in at.values())
        high = max(box[1][axis] for box in at.values())
        assert abs(low + high) < 1e-3


def test_it_says_the_box_of_each_piece_where_it_lies():
    told, data = asked(lidded(), bed=[256, 256])
    drawn = boxes(data)
    assert list(told["boxes"]) == ["tub", "lid"]
    for name, box in told["boxes"].items():
        assert box["min"] == pytest.approx(drawn[name][0], abs=1e-3)
        assert box["max"] == pytest.approx(drawn[name][1], abs=1e-3)


def test_a_piece_lies_on_the_side_making_json_says_of_the_part_as_assembled():
    # Down +z of the lid as assembled turns it over, which printables does too: the lip points up, either way.
    told, data = asked(lidded(), downs={"lid": [0, 0, 1]})
    assert told["turned"] == ["lid"]
    at = positions(*parse(data), "lid")
    top = at[np.abs(at[:, 2] - at[:, 2].max()) < 1e-3]
    # The lip, 50 x 30, is what is on top.
    assert sizes((top.min(axis=0), top.max(axis=0))) == [50, 30, 0]


def test_a_way_down_turns_a_piece_the_model_left_as_it_was():
    wedge = Box(40, 20, 10)
    layouts = {"assembly": {"wedge": wedge}, "print": {"wedge": wedge}}
    told, data = asked(layouts, downs={"wedge": [1, 0, 0]})
    assert told["turned"] == ["wedge"]
    low, high = boxes(data)["wedge"]
    assert sizes((low, high))[2] == 40
    assert abs(low[2]) < 1e-3


def test_a_piece_that_is_not_the_assembled_part_lies_as_the_model_prints_it():
    # Printed with a tab it hasn't got as assembled: the assembly's shape would lose it.
    plate = Box(40, 20, 4)
    layouts = {"assembly": {"plate": plate}, "print": {"plate": plate + Pos(25, 0, 0) * Box(10, 5, 4), "spare": Box(8, 8, 8)}}
    told, data = asked(layouts, downs={"plate": [1, 0, 0], "spare": [1, 0, 0]})
    assert (told["pieces"], told["turned"]) == (["plate", "spare"], [])
    assert sizes(boxes(data)["plate"]) == [50, 20, 4]


def test_the_rows_wrap_within_the_width_of_the_bed():
    parts = {name: Box(40, 20, 5) for name in "abc"}
    layouts = {"assembly": parts, "print": parts}
    _, data = asked(layouts, bed=[100, 100])
    at = boxes(data)
    # Two of 40 and their gap are 90; the third begins the next row, ten millimetres further along Y.
    assert abs(at["a"][0][1] - at["b"][0][1]) < 1e-3
    assert abs(at["c"][0][0] - at["a"][0][0]) < 1e-3
    assert abs(at["c"][0][1] - at["a"][1][1] - 10) < 1e-3
    assert max(box[1][0] for box in at.values()) - min(box[0][0] for box in at.values()) <= 100


def test_each_piece_has_the_colours_it_has_as_the_build_draws_it():
    red = Box(10, 10, 10)
    red.color = Color("#aa2233")
    layouts = {"assembly": {"plain": Box(5, 5, 5), "red": red}, "print": {"red": red, "plain": Box(5, 5, 5)}}
    scene, _, shapes, kept = built(layouts)
    told = queries.run(shapes, "laid_out", {"downs": {"red": [1, 0, 0]}, "bed": None}, kept)
    document, _ = parse(told.blob)
    factors = {}
    for node in document["nodes"]:
        triangles, _ = primitives(document, node["name"])
        factors[node["name"]] = document["materials"][triangles["material"]]["pbrMetallicRoughness"]["baseColorFactor"]
    from torno_kernel.glb import _linear

    main = {part["name"]: part["faceColours"][0] for part in scene["parts"] if part["layout"] == "assembly"}
    assert main["red"] == "#aa2233"
    for name, colour in main.items():
        assert factors[name] == _linear(colour)


def test_a_model_with_one_layout_has_nothing_laid_out():
    for layouts in ({"assembly": {"a": Box(1, 1, 1)}}, {"print": {"a": Box(1, 1, 1)}}, {"main": {"a": Box(1, 1, 1)}}):
        assert asked(layouts) == ({"pieces": [], "turned": [], "boxes": {}}, b"")


def test_a_bed_or_a_way_down_that_is_none_is_a_bad_request():
    for args in ({"bed": [0, 10]}, {"bed": "big"}, {"downs": {"a": [0, 0, 0]}}, {"downs": []}):
        with pytest.raises(queries.QueryError):
            asked({"assembly": {"a": Box(1, 1, 1)}, "print": {"a": Box(1, 1, 1)}}, **args)
