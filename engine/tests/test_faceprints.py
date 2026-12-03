"""``face_prints``: each face of a layout told as a print, so that main can hold two builds of a model against each other."""

import pytest
from build123d import Box, Cylinder, Pos, Sphere

from torno_kernel import queries, topo
from torno_kernel.queries import QueryError
from torno_kernel.tess import build_scene


def shapes_of(width, height):
    """A block `width` wide in X and `height` high in Z, with a boss on top: two fields, driving different faces."""
    block = Box(width, 20, 5) + Pos(0, 0, 2.5 + height / 2) * Box(6, 6, height)
    return build_scene({"main": {"block": block}}, "block.py")[2]


def prints(shapes):
    return queries.run(shapes, "face_prints", {"layout": "main"})["parts"]["block"]


def test_every_face_of_every_part_has_a_print_in_the_kernels_order():
    shapes = shapes_of(40, 4)
    told = prints(shapes)
    assert len(told) == len(topo.faces(shapes["main:block"]))
    for face in told:
        assert face["type"] == "plane"
        assert face["area"] > 0
        assert len(face["center"]) == 3 and len(face["normal"]) == 3
        assert face["box"][0] <= face["box"][1] or True
        assert all(low <= high for low, high in zip(*face["box"]))


def test_a_wider_block_moves_its_ends_and_changes_nothing_of_the_boss_top():
    before, after = prints(shapes_of(40, 4)), prints(shapes_of(42, 4))
    assert len(before) == len(after)
    moved = [i for i, (a, b) in enumerate(zip(before, after)) if a["center"] != b["center"] or a["area"] != b["area"]]
    unmoved = [i for i in range(len(before)) if i not in moved]
    assert moved and unmoved
    # The boss's top is among those that did not move: it is 6 x 6 at the same height.
    assert any(before[i]["normal"] == [0.0, 0.0, 1.0] and before[i]["area"] == pytest.approx(36) for i in unmoved)


def tub(boss: bool = False):
    """An open box 40 x 30 x 12 with 1.5 mm walls: its rim is a ring, whose centre of mass lies in the hole."""
    shell = Box(40, 30, 12) - Pos(0, 0, 1.5) * Box(37, 27, 12)
    if boss:
        # On the inside of one long wall, reaching the rim: the rim changes, and no other of its walls does.
        shell += Pos(0, 11.5, 1.5) * Box(6, 4, 9)
    return build_scene({"main": {"tub": shell}}, "tub.py")[2]


def parts_of(shapes):
    return queries.run(shapes, "face_prints", {"layout": "main"})


def off(shapes, index, point):
    """How far a point is from face `index` of the tub."""
    return queries.surface_of(shapes, "main:tub", None).face_at(index, point)[0]


def rim_of(prints_):
    return next(i for i, f in enumerate(prints_) if f["normal"] == [0.0, 0.0, 1.0] and f["box"][1][2] == pytest.approx(6))


def test_every_face_has_a_point_that_lies_on_it_with_its_normal_there():
    shapes = tub()
    told = parts_of(shapes)["parts"]["tub"]
    for index, face in enumerate(told):
        assert off(shapes, index, face["at"]) == pytest.approx(0, abs=1e-6)
        assert len(face["atNormal"]) == 3
    rim = told[rim_of(told)]
    # The centre of the rim is in its hole, which is why it is not enough.
    assert off(shapes, rim_of(told), rim["center"]) > 1
    # Where the centre is on the face, it is the point.
    floor = next(f for f in told if f["normal"] == [0.0, 0.0, -1.0])
    assert floor["at"] == pytest.approx(floor["center"])


def test_a_curved_face_has_a_point_on_its_surface():
    shapes = build_scene({"main": {"tub": Cylinder(8, 20) - Cylinder(6, 20)}}, "tub.py")[2]
    for index, face in enumerate(parts_of(shapes)["parts"]["tub"]):
        assert off(shapes, index, face["at"]) == pytest.approx(0, abs=1e-6), face


def refound(shapes, kind, print_):
    member = {"part": "tub", "kind": kind, "type": print_["type"].upper(), "point": print_["at"], "within": 0.5}
    if print_.get("atNormal"):
        member["normal"] = print_["atNormal"]
    return queries.run(shapes, "refind", {"layout": "main", "members": [member]})["members"][0]


def test_a_ring_that_changed_is_found_by_its_point():
    before = parts_of(tub())["parts"]["tub"]
    changed = tub(boss=True)
    after = parts_of(changed)["parts"]["tub"]
    found = refound(changed, "face", before[rim_of(before)])
    assert found["found"] != "lost"
    assert found["ref"] == f"tub/F{rim_of(after)}"
    assert after[rim_of(after)]["area"] != pytest.approx(before[rim_of(before)]["area"])


def test_every_edge_has_a_print_in_the_kernels_order_with_a_point_on_it():
    shapes = tub()
    told = parts_of(shapes)["edges"]["tub"]
    assert len(told) == len(topo.edges(shapes["main:tub"]))
    surface = queries.surface_of(shapes, "main:tub", None)
    for index, edge in enumerate(told):
        assert edge["type"] == "line"
        assert edge["length"] > 0
        assert all(low <= high for low, high in zip(*edge["box"]))
        assert surface.edge_at(index, edge["at"])[0] == pytest.approx(0, abs=1e-6)
        assert refound(shapes, "edge", edge)["ref"] == f"tub/E{index}"


def test_an_edge_with_no_curve_has_a_print_with_no_point():
    shapes = build_scene({"main": {"tub": Sphere(5)}}, "tub.py")[2]
    told = parts_of(shapes)["edges"]["tub"]
    assert len(told) == len(topo.edges(shapes["main:tub"]))
    assert any(edge["at"] is None for edge in told)


def test_a_layout_the_build_lacks_is_refused():
    with pytest.raises(QueryError):
        queries.run(shapes_of(40, 4), "face_prints", {"layout": "nope"})
    with pytest.raises(QueryError):
        queries.run(shapes_of(40, 4), "face_prints", {})
