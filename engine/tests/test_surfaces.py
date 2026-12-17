"""``surfaces``: what each flat and round face of a layout is, in the object frame, which main writes to ``faces.json``."""

import math

import numpy as np
import pytest
from build123d import Box, Cone, Cylinder, Plane, Pos, Rot, Sphere, mirror

from torno_kernel import queries, topo

WIDE, DEEP, HIGH, BORE = 40.0, 30.0, 10.0, 4.0


def bored():
    """A plate with one hole through it, its middle at the origin."""
    return Box(WIDE, DEEP, HIGH) - Cylinder(BORE, HIGH)


def surfaces(shapes: dict, layout: str = "assembly") -> dict:
    return queries.run(shapes, "surfaces", {"layout": layout})["parts"]


def of(shape) -> dict:
    return surfaces({"assembly:block": shape})["block"]


def planes(found: dict) -> list[dict]:
    return [face for face in found.values() if face["type"] == "plane"]


def cylinders(found: dict) -> list[dict]:
    return [face for face in found.values() if face["type"] == "cylinder"]


def test_a_box_with_a_hole_is_six_planes_and_one_cylinder_of_the_holes_radius():
    found = of(bored())
    assert len(planes(found)) == 6 and len(found) == 7
    [hole] = cylinders(found)
    assert hole["radius"] == pytest.approx(BORE, abs=1e-9)
    assert np.abs(hole["direction"]) == pytest.approx([0, 0, 1], abs=1e-9)
    assert hole["at"][:2] == pytest.approx([0, 0], abs=1e-9)


def test_every_normal_is_out_of_the_solid_and_every_point_on_its_face():
    half = {0: WIDE / 2, 1: DEEP / 2, 2: HIGH / 2}
    seen = set()
    for plane in planes(of(bored())):
        axis = int(np.argmax(np.abs(plane["normal"])))
        sign = np.sign(plane["normal"][axis])
        seen.add((axis, sign))
        assert np.linalg.norm(plane["normal"]) == pytest.approx(1)
        # Out of the plate: a face on the side it looks to.
        assert plane["at"][axis] == pytest.approx(sign * half[axis], abs=1e-9)
    assert len(seen) == 6


def test_the_faces_go_by_the_numbers_of_the_mesh_in_their_order():
    shape = bored()
    found = of(shape)
    numbers = [int(key) for key in found]
    assert numbers == sorted(numbers)
    kinds = [face.geom_type.name.lower() for face in shape.faces()]
    assert len(kinds) == len(topo.faces(shape))
    assert {int(key): face["type"] for key, face in found.items()} == {i: kind for i, kind in enumerate(kinds)}


def test_a_part_moved_and_turned_is_told_where_it_is():
    found = of(Pos(10, 20, 30) * Rot(0, 0, 30) * bored())
    turned = [math.cos(math.radians(30)), math.sin(math.radians(30)), 0]
    [along] = [p for p in planes(found) if np.dot(p["normal"], turned) > 0.999]
    assert along["normal"] == pytest.approx(turned, abs=1e-9)
    assert np.dot(np.subtract(along["at"], [10, 20, 30]), turned) == pytest.approx(WIDE / 2, abs=1e-9)
    [hole] = cylinders(found)
    assert hole["at"] == pytest.approx([10, 20, 30], abs=1e-9)
    assert hole["radius"] == pytest.approx(BORE, abs=1e-9)


def test_a_part_on_its_side_and_a_mirrored_one_keep_their_normals_out():
    for shape in (Rot(90, 0, 0) * bored(), mirror(Pos(30, 0, 0) * bored(), Plane.YZ)):
        middle = np.array(tuple(shape.bounding_box().center()))
        for plane in planes(of(shape)):
            assert np.dot(np.subtract(plane["at"], middle), plane["normal"]) > 0


def test_a_face_that_is_neither_flat_nor_round_is_left_out():
    assert of(Sphere(5)) == {}
    # A cone's two ends are flat; its side is neither.
    assert [face["type"] for face in of(Cone(6, 3, 8)).values()] == ["plane", "plane"]


def test_the_parts_of_the_layout_asked_are_told_by_their_names():
    shapes = {"assembly:lid": Box(1, 2, 3), "assembly:tub": Box(3, 2, 1), "print:lid": Box(1, 2, 3)}
    assert sorted(surfaces(shapes)) == ["lid", "tub"]
    assert sorted(surfaces(shapes, "print")) == ["lid"]


def test_a_layout_the_build_has_not_is_refused():
    with pytest.raises(queries.QueryError, match="nope"):
        surfaces({"assembly:lid": Box(1, 1, 1)}, "nope")
    with pytest.raises(queries.QueryError, match="layout"):
        queries.run({"assembly:lid": Box(1, 1, 1)}, "surfaces", {})


# What the viewer works out of two of these faces is what ``measure`` says of them: the sums, as they are done with
# nothing but ``at``, ``normal``, ``direction`` and ``radius`` (distance along a's normal or between the axes, the angle
# between outward normals 0 to 180 and with an axis 0 to 90), so that a size the viewer calls exact is exact.


def _unit(vector):
    return np.asarray(vector) / np.linalg.norm(vector)


def _direction(face):
    return _unit(face["normal"] if face["type"] == "plane" else face["direction"])


def _distance(a, b):
    between = np.subtract(b["at"], a["at"])
    if a["type"] == "plane":
        return abs(float(np.dot(between, _direction(a))))
    along = _direction(a)
    return float(np.linalg.norm(between - np.dot(between, along) * along))


def _angle(a, b):
    cosine = float(np.clip(np.dot(_direction(a), _direction(b)), -1, 1))
    if a["type"] == "plane" and b["type"] == "plane":
        return math.degrees(math.acos(cosine))
    if a["type"] != "plane" and b["type"] != "plane":
        return math.degrees(math.acos(abs(cosine)))
    return math.degrees(math.asin(abs(cosine)))


def test_what_the_sums_give_of_two_faces_is_what_the_engine_measures():
    pose = Pos(11, -7, 3) * Rot(20, 35, 50)
    shape = pose * (Box(60, 30, 12) - Pos(-20, 0, 0) * Cylinder(4, 12) - Pos(20, 5, 0) * Cylinder(2.5, 12) - Pos(0, 0, 0) * Rot(90, 0, 0) * Cylinder(3, 30))
    shapes = {"assembly:block": shape}
    found = surfaces(shapes)["block"]
    keys = list(found)
    compared = {"distance": 0, "angle": 0, "diameter": 0}

    def measured(kind, *ends):
        args = {"kind": kind, **{name: {"ref": f"assembly:block/F{key}"} for name, key in zip("ab", ends)}}
        return queries.run(shapes, "measure", args, {})["value"]

    for key in keys:
        if found[key]["type"] == "cylinder":
            assert measured("diameter", key) == pytest.approx(2 * found[key]["radius"], abs=1e-6)
            compared["diameter"] += 1
    for i, first in enumerate(keys):
        for second in keys[i + 1 :]:
            a, b = found[first], found[second]
            parallel = np.linalg.norm(np.cross(_direction(a), _direction(b))) < 1e-9
            if parallel and a["type"] == b["type"]:
                assert measured("distance", first, second) == pytest.approx(_distance(a, b), abs=1e-6)
                compared["distance"] += 1
            else:
                assert measured("angle", first, second) == pytest.approx(_angle(a, b), abs=1e-6)
                compared["angle"] += 1
    assert compared["distance"] >= 4 and compared["angle"] >= 20 and compared["diameter"] == 3
