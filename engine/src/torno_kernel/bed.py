"""``bed``: the flat face of a part that lies on the bed when a part is put down with a given way down."""

import math
from typing import Any

from . import extent, topo
from .queries import QueryError, _xyz, as_point, need_part

# How far a face's outward normal may be from the way down, degrees.
DEGREES = 1.0
# How near the part's extent along the way down a face must lie, mm.
ON_THE_BED = 0.01
# A way down this near an axis, in each of its three numbers, is said as the axis.
_ON_AXIS = 1e-9


def bed(shapes: dict[str, Any], args: dict[str, Any], kept: dict[Any, Any] | None = None) -> dict[str, Any]:
    """Answer ``bed``: ``layout``, ``part`` and ``down``, a direction in the part's frame as it stands.

    ``{"face": number | null, "area": mm², "why": …}``: of the part's flat faces whose outward normal is within
    ``DEGREES`` of ``down`` and that lie, all of them, within ``ON_THE_BED`` of the furthest the part reaches along
    ``down``, the largest by area (the first of the kernel's order of several as large). With none, ``face`` is null,
    ``area`` 0, and ``why`` says so in words; ``why`` is absent otherwise.
    """
    layout, part = args.get("layout"), args.get("part")
    if not isinstance(layout, str):
        raise QueryError("bad_request", "bed needs args.layout, a string")
    if not isinstance(part, str):
        raise QueryError("bad_request", "bed needs args.part, a string")
    down = as_point(args.get("down"))
    length = math.hypot(*down) if down is not None else 0.0
    if not length > 0:
        raise QueryError("bad_request", "bed needs args.down, three numbers that are not all zero")
    unit = [c / length + 0.0 for c in down]
    shape = need_part(shapes, layout, part)
    turned, turn = _turned(shape, unit)
    reach = extent.box(turned)[0][2]

    from build123d import Face

    facing = math.cos(math.radians(DEGREES))
    best: tuple[float, int] | None = None
    for index, topods in enumerate(topo.faces(shape)):
        face = Face(topods)
        if face.geom_type.name != "PLANE":
            continue
        normal = _xyz(face.normal_at(face.center()))
        if sum(a * b for a, b in zip(normal, unit)) < facing:
            continue
        # The furthest any point of the face is from the bed: of a flat face tilted off it, more than its nearest.
        if extent.box(_moved(topods, turn))[1][2] - reach > ON_THE_BED:
            continue
        area = extent.area_at_a_glance(topods).value
        if best is None or area > best[0] + 1e-9:
            best = (area, index)
    if best is None:
        return {"face": None, "area": 0, "why": f"No flat face of {part} lies on the bed with {_said(unit)} down"}
    return {"face": best[1], "area": best[0]}


def _turned(shape: Any, down: list[float]) -> tuple[Any, Any]:
    """The part turned so that ``down`` is -Z, and the turn: the bed is then at the least z the part reaches."""
    from OCP.gp import gp_Dir, gp_Quaternion, gp_Trsf, gp_Vec

    turn = gp_Trsf()
    way = gp_Dir(*down)
    turn.SetRotation(gp_Quaternion(gp_Vec(way.X(), way.Y(), way.Z()), gp_Vec(0, 0, -1)))
    return _moved(getattr(shape, "wrapped", shape), turn), turn


def _moved(topods: Any, turn: Any) -> Any:
    from OCP.TopLoc import TopLoc_Location

    return topods.Moved(TopLoc_Location(turn))


def _said(down: list[float]) -> str:
    """The way down in words: ``-z`` for an axis, else its three numbers."""
    for axis, letter in enumerate("xyz"):
        if all(abs(abs(c) - (1.0 if i == axis else 0.0)) <= _ON_AXIS for i, c in enumerate(down)):
            return f"{'+' if down[axis] > 0 else '-'}{letter}"
    return "(" + ", ".join(f"{round(c, 3) + 0.0:g}" for c in down) + ")"
