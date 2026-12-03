"""``faces``: the faces of the parts of a layout, listed in one answer, largest first."""

import math

import pytest
from build123d import Box, Cylinder, Pos, Rot, Sphere

from torno_kernel import queries, topo
from torno_kernel.queries import QueryError
from torno_kernel.tess import build_scene


def built(**parts):
    return build_scene({"main": parts}, "m.py", {})[2]


def listed(shapes, **args):
    return queries.run(shapes, "faces", {"layout": "main", **args})


def test_every_face_of_every_part_is_told_the_largest_first():
    shapes = built(plate=Box(40, 30, 5), post=Pos(100, 0, 0) * Cylinder(3, 20))
    told = listed(shapes)
    assert told["total"] == told["matched"] == 6 + 3
    assert len(told["faces"]) == 9
    areas = [one["area"] for one in told["faces"]]
    assert areas == sorted(areas, reverse=True)
    assert {one["ref"] for one in told["faces"]} == {f"plate/F{i}" for i in range(6)} | {f"post/F{i}" for i in range(3)}


def test_a_plane_has_its_normal_and_centre_and_a_cylinder_its_axis_and_radius():
    told = listed(built(post=Pos(7, -4, 10) * Cylinder(3, 20)))
    wall = next(one for one in told["faces"] if one["type"] == "cylinder")
    assert wall["radius"] == pytest.approx(3)
    assert wall["axis"]["at"][:2] == pytest.approx([7, -4])
    assert [abs(c) for c in wall["axis"]["direction"]] == pytest.approx([0, 0, 1])
    assert wall["area"] == pytest.approx(2 * math.pi * 3 * 20)
    assert wall["areaExact"] is True
    assert "normal" not in wall
    top = next(one for one in told["faces"] if one["type"] == "plane" and one["centre"][2] > 10)
    assert top["normal"] == pytest.approx([0, 0, 1])
    assert top["centre"] == pytest.approx([7, -4, 20])
    assert "axis" not in top and "radius" not in top


def test_a_number_in_the_ref_is_the_faces_own():
    shapes = built(plate=Box(40, 30, 5))
    for one in listed(shapes)["faces"]:
        own = queries.run(shapes, "face", {"layout": "main", "ref": one["ref"]})
        assert own["centre"] == pytest.approx(one["centre"]), one["ref"]


def test_the_parts_asked_for_alone_are_looked_at():
    shapes = built(plate=Box(40, 30, 5), post=Pos(100, 0, 0) * Cylinder(3, 20))
    told = listed(shapes, parts=["post"])
    assert told["total"] == 3
    assert {one["ref"].split("/")[0] for one in told["faces"]} == {"post"}


def test_a_direction_keeps_the_planes_that_face_it_and_the_surfaces_that_turn_about_it():
    shapes = built(plate=Box(40, 30, 5), pin=Pos(100, 0, 0) * Rot(0, 90, 0) * Cylinder(3, 20))
    up = listed(shapes, direction=[0, 0, 1])
    assert [(one["type"], one["normal"]) for one in up["faces"]] == [("plane", pytest.approx([0, 0, 1]))]
    assert (up["total"], up["matched"]) == (9, 1)
    # A plane faces one way, so -X is not +X. An axis runs both ways, so the pin's wall, along X, is told for either.
    for way in ([1, 0, 0], [-2, 0, 0]):
        kinds = sorted((one["type"], one["ref"].split("/")[0]) for one in listed(shapes, direction=way)["faces"])
        assert kinds == [("cylinder", "pin"), ("plane", "pin"), ("plane", "plate")], way


def test_within_widens_the_direction_in_degrees():
    shapes = built(slope=Rot(10, 0, 0) * Box(10, 10, 10))
    assert listed(shapes, direction=[0, 0, 1])["matched"] == 0
    assert listed(shapes, direction=[0, 0, 1], within=9)["matched"] == 0
    assert listed(shapes, direction=[0, 0, 1], within=11)["matched"] == 1


def test_a_sphere_has_no_direction():
    shapes = built(ball=Sphere(6))
    assert listed(shapes)["faces"][0]["type"] == "sphere"
    assert listed(shapes, direction=[0, 0, 1], within=90)["matched"] == 0


def test_a_least_area_leaves_the_smaller_ones_out_and_a_limit_keeps_the_largest():
    shapes = built(plate=Box(40, 30, 5))
    large = listed(shapes, minArea=1000)
    assert (large["total"], large["matched"]) == (6, 2)
    few = listed(shapes, limit=3)
    assert (few["total"], few["matched"], len(few["faces"])) == (6, 6, 3)
    assert [one["area"] for one in few["faces"]] == pytest.approx([1200, 1200, 200])


def test_faces_of_one_area_come_in_the_order_of_their_numbers():
    shapes = built(cube=Box(10, 10, 10))
    assert [one["ref"] for one in listed(shapes)["faces"]] == [f"cube/F{i}" for i in range(len(topo.faces(shapes["main:cube"])))]


@pytest.mark.parametrize(
    "args, kind, said",
    [
        ({"layout": None}, "bad_request", "faces needs args.layout"),
        ({"layout": "sky"}, "bad_ref", "no layout 'sky'"),
        ({"parts": ["nope"]}, "bad_ref", "no part"),
        ({"parts": "plate"}, "bad_request", "args.parts is a list"),
        ({"direction": [0, 0, 0]}, "bad_request", "args.direction"),
        ({"direction": [0, 0]}, "bad_request", "args.direction"),
        ({"within": 91}, "bad_request", "args.within"),
        ({"minArea": -1}, "bad_request", "args.minArea"),
        ({"limit": 0}, "bad_request", "args.limit"),
        ({"limit": 501}, "bad_request", "args.limit"),
        ({"limit": True}, "bad_request", "args.limit"),
    ],
)
def test_what_is_asked_wrong_is_refused_in_words(args, kind, said):
    with pytest.raises(QueryError, match=said) as e:
        listed(built(plate=Box(1, 1, 1)), **args)
    assert e.value.kind == kind
