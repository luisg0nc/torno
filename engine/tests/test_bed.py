"""``bed``: the flat face of a part that lies on the bed, with a given way down."""

import math

import pytest
from build123d import Box, Compound, Cylinder, Pos, Rot, Sphere

from torno_kernel import queries, topo
from torno_kernel.queries import QueryError
from torno_kernel.tess import build_scene


def built(**parts):
    return build_scene({"main": parts}, "m.py", {})[2]


def bed(shapes, part, down):
    return queries.run(shapes, "bed", {"layout": "main", "part": part, "down": down})


def normal_of(shapes, key, index):
    return queries.describe(shapes, f"{key}/F{index}")["normal"]


def test_a_boxs_minus_z_gives_its_bottom_face():
    shapes = built(lid=Pos(5, 6, 7) * Box(40, 30, 5))
    told = bed(shapes, "lid", [0, 0, -1])
    assert normal_of(shapes, "main:lid", told["face"]) == pytest.approx([0, 0, -1])
    assert told["area"] == pytest.approx(1200)
    assert "why" not in told


@pytest.mark.parametrize("down, area", [([0, 0, 1], 1200), ([-1, 0, 0], 150), ([0, 3, 0], 200)])
def test_each_way_down_gives_the_face_that_looks_that_way(down, area):
    shapes = built(lid=Box(40, 30, 5))
    told = bed(shapes, "lid", down)
    unit = [c / math.hypot(*down) for c in down]
    assert normal_of(shapes, "main:lid", told["face"]) == pytest.approx(unit)
    assert told["area"] == pytest.approx(area)


def test_a_sphere_has_no_flat_face_on_the_bed_and_it_is_said_in_words():
    told = bed(built(lid=Sphere(10)), "lid", [0, 0, -1])
    assert told == {"face": None, "area": 0, "why": "No flat face of lid lies on the bed with -z down"}


def test_a_way_down_that_is_no_axis_is_said_by_its_numbers():
    told = bed(built(lid=Box(10, 10, 10)), "lid", [0, 1, -1])
    assert told["why"] == "No flat face of lid lies on the bed with (0, 0.707, -0.707) down"


def test_a_flat_face_above_the_lowest_point_does_not_lie_on_the_bed():
    # A step: a wide plate at z 0 to 2 and a foot under its middle reaching z -3. The plate's underside is the larger.
    shapes = built(lid=Pos(0, 0, 1) * Box(40, 30, 2) + Pos(0, 0, -1.5) * Box(5, 5, 3))
    told = bed(shapes, "lid", [0, 0, -1])
    assert told["area"] == pytest.approx(25)


def test_a_curved_face_that_reaches_further_down_leaves_nothing_on_the_bed():
    # A ball under a plate: the plate's underside is flat, and the ball's lowest point is 8 mm below it.
    shapes = built(lid=Pos(0, 0, 1) * Box(40, 30, 2) + Pos(0, 0, -3) * Sphere(5))
    assert bed(shapes, "lid", [0, 0, -1])["face"] is None


def test_of_several_faces_on_the_bed_the_largest_is_given():
    feet = Compound([Pos(0, 0, 0) * Box(4, 4, 4), Pos(20, 0, 0) * Box(9, 9, 4)])
    shapes = built(lid=feet)
    told = bed(shapes, "lid", [0, 0, -1])
    assert told["area"] == pytest.approx(81)
    assert len(topo.faces(shapes["main:lid"])) == 12


@pytest.mark.parametrize("tilt, found", [(0.5, True), (2.0, False)])
def test_the_normal_may_be_a_degree_off_the_way_down(tilt, found):
    shapes = built(lid=Box(40, 30, 5))
    down = [math.sin(math.radians(tilt)), 0, -math.cos(math.radians(tilt))]
    told = bed(shapes, "lid", down)
    # Tilted, the face is no longer all at the part's extent along down: one edge of it is, so it is off the bed
    # by 40·sin(tilt), more than 0.01 mm. A small part keeps within it.
    assert told["face"] is None
    small = built(lid=Box(0.5, 0.5, 5))
    assert (bed(small, "lid", down)["face"] is not None) is found


def test_a_part_turned_in_its_layout_is_asked_as_it_stands():
    shapes = built(lid=Rot(90, 0, 0) * (Pos(0, 0, 8) * Cylinder(10, 4)))
    told = bed(shapes, "lid", [0, 1, 0])
    assert told["area"] == pytest.approx(math.pi * 100)


@pytest.mark.parametrize(
    "args, kind, said",
    [
        ({"part": "lid", "down": [0, 0, -1]}, "bad_request", "bed needs args.layout"),
        ({"layout": "main", "down": [0, 0, -1]}, "bad_request", "bed needs args.part"),
        ({"layout": "main", "part": "nope", "down": [0, 0, -1]}, "bad_ref", "no part 'nope' in main"),
        ({"layout": "main", "part": "lid"}, "bad_request", "bed needs args.down"),
        ({"layout": "main", "part": "lid", "down": [0, 0, 0]}, "bad_request", "bed needs args.down"),
        ({"layout": "main", "part": "lid", "down": [0, 0, float("inf")]}, "bad_request", "bed needs args.down"),
    ],
)
def test_what_is_asked_wrong_is_refused_in_words(args, kind, said):
    with pytest.raises(QueryError, match=said) as e:
        queries.run(built(lid=Box(1, 1, 1)), "bed", args)
    assert e.value.kind == kind
