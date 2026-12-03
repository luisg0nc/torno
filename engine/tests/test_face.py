"""``face``: a face's geometry, with the triangles the build draws it with."""

import math

import numpy as np
import pytest
from build123d import Box, Cone, Cylinder, Pos, Sphere, Torus

from torno_kernel import queries, tess, topo
from torno_kernel.queries import QueryError
from torno_kernel.tess import build_scene


def built(**parts):
    return build_scene({"main": parts}, "m.py", {})[2]


def face(shapes, ref):
    return queries.run(shapes, "face", {"layout": "main", "ref": ref})


def faces_of(shapes, part):
    return [face(shapes, f"{part}/F{i}") for i in range(len(topo.faces(shapes[f"main:{part}"])))]


def one(shapes, part, type, **wanted):
    found = [f for f in faces_of(shapes, part) if f["type"] == type and all(f[k] == pytest.approx(v) for k, v in wanted.items())]
    assert len(found) == 1, found
    return found[0]


def mesh_area(mesh) -> float:
    points = np.array(mesh["positions"]).reshape(-1, 3)
    corners = np.array(mesh["triangles"]).reshape(-1, 3)
    a, b, c = (points[corners[:, i]] for i in range(3))
    return float(np.linalg.norm(np.cross(b - a, c - a), axis=1).sum()) / 2


def test_a_plates_top_face_is_a_plane_with_its_normal_outline_and_two_triangles():
    shapes = built(plate=Pos(10, 20, 30) * Box(40, 30, 5))
    top = one(shapes, "plate", "plane", normal=[0, 0, 1])
    assert top["area"] == pytest.approx(1200)
    assert top["centre"] == pytest.approx([10, 20, 32.5])
    assert top["box"]["min"] == pytest.approx([-10, 5, 32.5], abs=1e-6)
    assert top["box"]["max"] == pytest.approx([30, 35, 32.5], abs=1e-6)
    assert sorted(tuple(round(c, 6) for c in p) for p in top["outline"]) == [
        (-10, 5, 32.5), (-10, 35, 32.5), (30, 5, 32.5), (30, 35, 32.5)
    ]
    assert "axis" not in top and "radius" not in top
    assert len(top["mesh"]["positions"]) == 4 * 3 and len(top["mesh"]["triangles"]) == 2 * 3
    assert sorted(set(top["mesh"]["triangles"])) == [0, 1, 2, 3]
    assert mesh_area(top["mesh"]) == pytest.approx(1200)
    assert all(z == pytest.approx(32.5) for z in top["mesh"]["positions"][2::3])


def test_a_cylinder_tells_its_axis_and_radius_and_has_no_normal_or_outline():
    shapes = built(post=Pos(7, -4, 10) * Cylinder(3, 20))
    wall = one(shapes, "post", "cylinder")
    assert wall["radius"] == pytest.approx(3)
    assert wall["axis"]["at"][:2] == pytest.approx([7, -4])
    assert [abs(c) for c in wall["axis"]["direction"]] == pytest.approx([0, 0, 1])
    assert "normal" not in wall and "outline" not in wall
    assert wall["area"] == pytest.approx(2 * math.pi * 3 * 20)
    points = np.array(wall["mesh"]["positions"]).reshape(-1, 3)
    assert np.hypot(points[:, 0] - 7, points[:, 1] + 4) == pytest.approx(3, abs=1e-5)
    assert mesh_area(wall["mesh"]) == pytest.approx(wall["area"], rel=0.02)


@pytest.mark.parametrize(
    "shape, type, radius, axis",
    [(Cone(8, 3, 10), "cone", None, True), (Sphere(6), "sphere", 6, False), (Torus(12, 2), "torus", None, True)],
)
def test_the_other_surfaces_say_what_they_have(shape, type, radius, axis):
    told = one(built(thing=shape), "thing", type)
    assert ("axis" in told) is axis
    if axis:
        assert [abs(c) for c in told["axis"]["direction"]] == pytest.approx([0, 0, 1])
    if radius is None:
        assert "radius" not in told
    else:
        assert told["radius"] == pytest.approx(radius)
    assert told["mesh"]["triangles"]


def test_a_surface_that_is_none_of_those_is_other(spline_prism):
    prism, _, _ = spline_prism
    types = {f["type"] for f in faces_of(built(prism=prism), "prism")}
    assert types == {"plane", "other"}


def test_the_mesh_is_the_builds_own_tessellation_face_by_face():
    shapes = built(plate=Box(40, 30, 5) - Cylinder(4, 20))
    vertices, triangles, per_face = tess.mesh_faces(shapes["main:plate"])
    ends = np.cumsum(per_face)
    for index, told in enumerate(faces_of(shapes, "plate")):
        mine = vertices[triangles[ends[index] - per_face[index] : ends[index]]]
        points = np.array(told["mesh"]["positions"]).reshape(-1, 3)
        assert points[np.array(told["mesh"]["triangles"]).reshape(-1, 3)] == pytest.approx(mine)


@pytest.mark.parametrize(
    "args, kind, said",
    [
        ({"ref": "plate/F0"}, "bad_request", "face needs args.layout"),
        ({"layout": "main"}, "bad_request", "face needs args.ref"),
        ({"layout": "main", "ref": "plate"}, "bad_request", "is not a face"),
        ({"layout": "main", "ref": "plate/E0"}, "bad_request", "is not a face"),
        ({"layout": "main", "ref": "plate/F99"}, "bad_ref", "there is no F99"),
        ({"layout": "main", "ref": "nope/F0"}, "bad_ref", "no part"),
        ({"layout": "sky", "ref": "plate/F0"}, "bad_ref", "no layout 'sky'"),
    ],
)
def test_what_is_asked_wrong_is_refused_in_words(args, kind, said):
    with pytest.raises(QueryError, match=said) as e:
        queries.run(built(plate=Box(1, 1, 1)), "face", args)
    assert e.value.kind == kind
