"""``face``: one face's geometry, for whoever draws or builds against it."""

from typing import Any

import numpy as np

from . import extent, queries, tess
from .queries import QueryError, _xyz, need_layout

_TYPES = {"PLANE": "plane", "CYLINDER": "cylinder", "CONE": "cone", "SPHERE": "sphere", "TORUS": "torus"}
# The surfaces that turn about one axis. A sphere turns about any.
_TURNED = ("cylinder", "cone", "torus")


def face(shapes: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    """Answer ``face``: ``layout`` and ``ref``, a face as ``part/F<i>``.

    In mm, in the part's frame: ``type`` (``plane``, ``cylinder``, ``cone``, ``sphere``, ``torus`` or ``other``),
    ``area``, ``centre``, ``box`` (``min``, ``max``) and ``mesh``, the triangles the build draws that face with
    (``positions``, three numbers a vertex, and ``triangles``, three vertex numbers each). A plane has its outward
    ``normal`` and its ``outline``, the outer wire as ``queries.outline`` tells it (absent of one that has none to
    tell). A cylinder, a cone and a torus have their ``axis`` (``at``, ``direction``); a cylinder and a sphere their
    ``radius``.
    """
    from build123d import Face

    layout, ref = args.get("layout"), args.get("ref")
    if not isinstance(layout, str):
        raise QueryError("bad_request", "face needs args.layout, a string")
    if not isinstance(ref, str):
        raise QueryError("bad_request", "face needs args.ref, a string: part/F<i>")
    need_layout(shapes, layout)
    key, kind, topods = queries.resolve(shapes, f"{layout}:{ref}")
    if kind != "face":
        raise QueryError("bad_request", f"{ref} is not a face: its ref is part/F<i>")
    one = Face(topods)
    type = type_of(one)
    centre = one.center()
    low, high = extent.box(topods)
    told: dict[str, Any] = {
        "type": type,
        "area": extent.area_at_a_glance(topods).value,
        "centre": _xyz(centre),
        "box": {"min": low, "max": high},
        "mesh": _mesh(shapes[key], int(ref.rsplit("/F", 1)[1])),
        **way_of(one, type, centre),
    }
    if type == "plane":
        try:
            told["outline"] = queries.outline(shapes, f"{layout}:{ref}")["points"]
        except QueryError:
            pass  # too many edges for an outline, or a wire that encloses nothing
    return told


def type_of(one: Any) -> str:
    """What surface a ``Face`` is: ``plane``, ``cylinder``, ``cone``, ``sphere``, ``torus`` or ``other``."""
    return _TYPES.get(one.geom_type.name, "other")


def way_of(one: Any, type: str, centre: Any) -> dict[str, Any]:
    """Which way a face goes: the ``normal``, ``axis`` and ``radius`` that its type has, as ``face`` tells them."""
    told: dict[str, Any] = {}
    if type == "plane":
        told["normal"] = _xyz(one.normal_at(centre))
    if type in _TURNED:
        axis = one.axis_of_rotation
        if axis is not None:
            told["axis"] = {"at": _xyz(axis.position), "direction": _xyz(axis.direction)}
    if type in ("cylinder", "sphere"):
        radius = one.radius
        if radius is not None:
            told["radius"] = float(radius)
    return told


def _mesh(shape: Any, index: int) -> dict[str, list[float] | list[int]]:
    """The triangles of face ``index`` in the part's tessellation (``tess.mesh_faces``), with their own vertices."""
    vertices, triangles, per_face = tess.mesh_faces(shape)
    end = int(per_face[: index + 1].sum())
    corners = triangles[end - int(per_face[index]) : end]
    used, renumbered = np.unique(corners, return_inverse=True)
    return {
        "positions": (vertices[used] + 0.0).ravel().tolist(),
        "triangles": renumbered.ravel().tolist(),
    }
