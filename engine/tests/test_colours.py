"""Each solid's colour, as the model gave it: drawn in the scene's file, and written into a STEP and a 3MF from the
same place (``colours.py``). A solid with none is the grey every part was."""

import json
import re
import struct

import pytest
from build123d import Box, Color, Compound, Location, Pos, Shell, import_step

from torno_kernel import colours, queries, topo
from torno_kernel.colours import PALETTE
from torno_kernel.glb import of_scene
from torno_kernel.loader import Layouts
from torno_kernel.tess import build_scene

EDGES = [0.03, 0.04, 0.05, 1]
RED, BLUE = "#cc4422", "#2255cc"


def coloured(shape, colour):
    shape.color = Color(colour)
    return shape


def two() -> Compound:
    """A red box and, apart from it, one with no colour, as children of one part."""
    return Compound(children=[coloured(Box(10, 10, 10), RED), Pos(30, 0, 0) * Box(4, 4, 4)])


def linear(colour: str) -> list[float]:
    """The linear factors glTF takes of an sRGB colour."""
    out = []
    for at in (1, 3, 5):
        c = int(colour[at : at + 2], 16) / 255
        out.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return [*out, 1]


def drawn(**parts):
    scene, blob, _ = build_scene({"main": parts}, "m.py", {})
    data, refs, _ = of_scene(scene, blob)
    length = struct.unpack_from("<I", data, 12)[0]
    return json.loads(data[20 : 20 + length]), refs, scene


def faces_by_colour(document, refs, node: str) -> dict[tuple, list[int]]:
    """Which faces of a node are drawn in which colour: by the ref map's triangles, counted over the primitives."""
    [mesh] = [document["meshes"][n["mesh"]] for n in document["nodes"] if n["name"] == node]
    spans, start = [], 0
    for primitive in mesh["primitives"]:
        if primitive.get("mode", 4) != 4:
            continue
        count = document["accessors"][primitive["indices"]]["count"] // 3
        factor = document["materials"][primitive["material"]]["pbrMetallicRoughness"]["baseColorFactor"]
        spans.append((start, start + count, tuple(round(c, 4) for c in factor)))
        start += count
    found: dict[tuple, list[int]] = {}
    for one in refs["ranges"]:
        if one["node"] != node:
            continue
        [colour] = [c for low, high, c in spans if low <= one["from"] and one["to"] <= high]
        found.setdefault(colour, []).append(int(one["ref"].rsplit("/F", 1)[1]))
    return found


def key(factor: list[float]) -> tuple:
    return tuple(round(c, 4) for c in factor)


def drawn_in(scene) -> dict[str, set[str]]:
    """The colours each part of a built scene is drawn in, by ``<layout>:<name>``."""
    return {part["key"]: set(part["faceColours"]) for part in scene["parts"]}


def test_a_piece_with_no_colour_gets_one_by_its_place_in_the_models_order():
    several = Compound([Box(1, 1, 1), Pos(5, 0, 0) * Box(1, 1, 1)])
    document, refs, scene = drawn(zed=Box(10, 10, 2), alpha=Pos(20, 0, 0) * several)
    assert drawn_in(scene) == {"main:zed": {PALETTE[0]}, "main:alpha": {PALETTE[1]}}
    for node, colour in (("zed", PALETTE[0]), ("alpha", PALETTE[1])):
        assert list(faces_by_colour(document, refs, node)) == [key(linear(colour))]


def test_the_colours_are_the_same_every_build():
    build = lambda: drawn(**{name: Pos(5 * at, 0, 0) * Box(1, 1, 1) for at, name in enumerate("qwerty")})[2]
    assert drawn_in(build()) == drawn_in(build())


def test_past_the_palettes_end_it_begins_again():
    _, _, scene = drawn(**{f"p{at}": Pos(5 * at, 0, 0) * Box(1, 1, 1) for at in range(len(PALETTE) + 2)})
    assert [part["faceColours"][0] for part in scene["parts"]] == [*PALETTE, *PALETTE[:2]]


def test_a_colour_the_model_sets_wins_and_takes_no_other_pieces_colour():
    _, _, scene = drawn(a=Box(1, 1, 1), b=Pos(5, 0, 0) * coloured(Box(1, 1, 1), RED), c=Pos(10, 0, 0) * Box(1, 1, 1))
    assert drawn_in(scene) == {"main:a": {PALETTE[0]}, "main:b": {RED}, "main:c": {PALETTE[2]}}


def test_a_piece_has_one_colour_in_every_layout():
    lid, tub = Box(1, 1, 1), Pos(5, 0, 0) * Box(1, 1, 1)
    scene, _, _ = build_scene({"assembly": {"tub": tub, "lid": lid}, "print": {"lid": lid, "tub": tub}}, "m.py", {})
    assert drawn_in(scene) == {
        "assembly:tub": {PALETTE[0]},
        "assembly:lid": {PALETTE[1]},
        "print:lid": {PALETTE[1]},
        "print:tub": {PALETTE[0]},
    }


def test_the_bought_parts_are_counted_last_so_that_adding_one_recolours_no_made_piece():
    made, flat, bearing = Box(1, 1, 1), Pos(5, 0, 0) * Box(1, 1, 1), Pos(10, 0, 0) * Box(1, 1, 1)
    layouts = Layouts({"assembly": {"tub": made, "608zz": bearing}, "print": {"tub_flat": flat}})
    layouts.references = frozenset({"608zz"})
    scene, _, _ = build_scene(layouts, "m.py", {})
    assert drawn_in(scene) == {"assembly:tub": {PALETTE[0]}, "print:tub_flat": {PALETTE[1]}, "assembly:608zz": {PALETTE[2]}}


def test_a_coloured_part_is_drawn_in_its_colour_and_its_edges_stay_dark():
    document, refs, _ = drawn(tub=coloured(Box(10, 10, 10), RED))
    assert faces_by_colour(document, refs, "tub") == {key(linear(RED)): list(range(6))}
    [edges] = [p for p in document["meshes"][0]["primitives"] if p.get("mode") == 1]
    assert document["materials"][edges["material"]]["pbrMetallicRoughness"]["baseColorFactor"] == EDGES


def test_each_solid_of_a_part_is_drawn_in_its_own_colour_and_one_with_none_in_its_pieces():
    document, refs, _ = drawn(rig=two())
    assert faces_by_colour(document, refs, "rig") == {key(linear(RED)): list(range(6)), key(linear(PALETTE[0])): list(range(6, 12))}


def test_two_parts_of_one_colour_share_a_material():
    document, _, _ = drawn(a=coloured(Box(1, 1, 1), BLUE), b=Pos(5, 0, 0) * coloured(Box(1, 1, 1), BLUE))
    assert [m["pbrMetallicRoughness"]["baseColorFactor"] for m in document["materials"]][0] == EDGES
    assert len(document["materials"]) == 2


def test_the_colour_of_a_solid_is_its_own_before_that_of_what_holds_it():
    inner = Compound(children=[coloured(Box(1, 1, 1), BLUE), Pos(5, 0, 0) * Box(1, 1, 1)])
    inner.color = Color(RED)
    assert colours.solid_colours(inner) == [BLUE, RED]
    assert colours.solid_colours(two()) == [RED, None]
    assert colours.solid_colours(Box(1, 1, 1)) == [None]


def test_a_part_that_was_moved_keeps_each_solids_colour():
    assert colours.solid_colours(two().moved(Location((0, 0, 50)))) == [RED, None]


def test_a_part_with_no_solid_has_its_own_colour_on_its_faces():
    shell = coloured(Shell(Box(1, 1, 1).faces()[:3]), RED)
    assert colours.face_colours(shell) == [RED] * len(topo.faces(shell))
    _, _, scene = drawn(skin=Shell(Box(1, 1, 1).faces()[:3]))
    assert drawn_in(scene) == {"main:skin": {PALETTE[0]}}


def test_an_assembly_a_model_imports_from_a_step_is_drawn_in_its_components_colours(tmp_path):
    shapes = drawn_shapes(tub=coloured(Box(10, 10, 10), RED), lid=Pos(30, 0, 0) * coloured(Box(4, 4, 4), BLUE))
    path = tmp_path / "rig.step"
    path.write_bytes(export(shapes, "step", ["tub", "lid"]))
    document, refs, _ = drawn(bought=import_step(path))
    assert faces_by_colour(document, refs, "bought") == {key(linear(RED)): list(range(6)), key(linear(BLUE)): list(range(6, 12))}


def styled(step: str) -> list[tuple[str, str]]:
    """What a STEP file gives a colour: the kind of thing and the colour of each. A CAD program reads these."""
    lines = dict(re.findall(r"^(#\d+) = (.*?);$", step.replace("\n  ", " "), re.MULTILINE))

    def colour_under(ref: str) -> str:
        said = lines[ref]
        if said.startswith("COLOUR_RGB"):
            return "#" + "".join(f"{round(float(c) * 255):02x}" for c in re.findall(r"[\d.]+", said.split("',", 1)[1]))
        return next(found for found in (colour_under(r) for r in re.findall(r"#\d+", said)) if found)

    found = []
    for said in lines.values():
        match = re.match(r"STYLED_ITEM\('color',\((#\d+)\),(#\d+)\)", said)
        if match:
            found.append((lines[match[2]].split("(")[0], colour_under(match[1])))
    return sorted(found)


def drawn_shapes(**parts):
    return build_scene({"main": parts}, "m.py", {})[2]


def export(shapes, format, parts, **more) -> bytes:
    return queries.run(shapes, "export", {"format": format, "layout": "main", "parts": parts, **more}).blob


def test_a_step_holds_each_solids_colour(tmp_path):
    shapes = drawn_shapes(rig=two(), lid=Pos(0, 40, 0) * coloured(Box(3, 3, 3), BLUE), plain=Pos(0, 80, 0) * Box(2, 2, 2))
    path = tmp_path / "parts.step"
    path.write_bytes(export(shapes, "step", ["rig", "lid", "plain"]))
    # The red solid of the rig and the whole of the lid; the solid with none and the plain part have their pieces'.
    found = styled(path.read_text())
    assert sorted(colour for _, colour in found) == sorted([RED, BLUE, PALETTE[0], PALETTE[2]])
    assert ("MANIFOLD_SOLID_BREP", RED) in found
    # And it still reads back as the model, solid for solid.
    said = queries.run(shapes, "export_check", {"format": "step", "layout": "main", "parts": ["rig", "lid", "plain"], "path": str(path)})
    assert said["passed"] is True, said["problems"]


def three_mf_colours(data: bytes) -> dict[str, str | None]:
    """The colour of each mesh object of a 3MF, by its name."""
    from torno_kernel.export import _lib3mf

    wrapper = _lib3mf()
    model = wrapper.CreateModel()
    model.QueryReader("3mf").ReadFromBuffer(list(data))
    objects = model.GetMeshObjects()
    found: dict[str, str | None] = {}
    while objects.MoveNext():
        one = objects.GetCurrentMeshObject()
        resource, prop, has = one.GetObjectLevelProperty()
        if not has:
            found[one.GetName()] = None
            continue
        colour = model.GetBaseMaterialGroupByID(resource).GetDisplayColor(prop)
        found[one.GetName()] = "#{:02x}{:02x}{:02x}".format(colour.Red, colour.Green, colour.Blue)
    return found


@pytest.mark.parametrize("down", [{}, {"rig": [1, 0, 0]}], ids=["as the layout has it", "laid on the bed"])
def test_a_3mf_holds_each_solids_colour(down):
    shapes = drawn_shapes(rig=two(), plain=Pos(0, 80, 0) * Box(2, 2, 2))
    data = export(shapes, "3mf", ["rig", "plain"], down=down)
    assert three_mf_colours(data) == {"rig 1": RED, "rig 2": PALETTE[0], "plain": PALETTE[1]}


@pytest.mark.parametrize("format", ["step", "3mf"])
def test_a_file_has_each_piece_in_the_colour_it_is_drawn_in(format, tmp_path):
    """With a bought part and a part of the print layout alone, which the order of the shapes alone would count wrong."""
    layouts = Layouts(
        {
            "assembly": {"tub": Box(3, 3, 3), "608zz": Pos(9, 0, 0) * Box(2, 2, 2)},
            "print": {"coupon": Box(1, 1, 1), "tub": Pos(20, 0, 0) * Box(3, 3, 3)},
        }
    )
    layouts.references = frozenset({"608zz"})
    kept: dict = {}
    scene, _, shapes = build_scene(layouts, "m.py", kept)
    drawn_as = {part["name"]: part["faceColours"][0] for part in scene["parts"] if part["layout"] == "print"}
    assert drawn_as == {"coupon": PALETTE[1], "tub": PALETTE[0]}
    asked = {"format": format, "layout": "print", "parts": ["coupon", "tub"]}
    data = queries.run(shapes, "export", asked, kept).blob
    if format == "3mf":
        assert three_mf_colours(data) == drawn_as
    else:
        (tmp_path / "print.step").write_bytes(data)
        assert sorted(colour for _, colour in styled((tmp_path / "print.step").read_text())) == sorted(drawn_as.values())


def test_a_caller_gives_an_export_no_colours_of_its_own():
    """The model's are the one place they come from."""
    shapes = drawn_shapes(tub=coloured(Box(3, 3, 3), BLUE))
    assert three_mf_colours(export(shapes, "3mf", ["tub"], colors={"tub": RED})) == {"tub": BLUE}
