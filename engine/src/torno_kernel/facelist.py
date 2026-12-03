"""``faces``: the faces of the parts of a layout in one answer, so that nobody has to ask about them one by one."""

import math
from typing import Any

from . import extent, face, queries, topo
from .queries import QueryError, _is_coordinate, _xyz, as_point, need_layout, need_part

# The most faces one answer lists, and how many it lists where none is asked for.
MOST = 500
LIMIT = 50
# How far from the direction asked for a face may point, in degrees, where nothing says.
WITHIN = 5.0


def faces(shapes: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    """Answer ``faces``: ``layout``, and each of these or not: ``parts`` (their names, else all of the layout's),
    ``direction`` (three numbers) with ``within`` (degrees, 0 to 90, 5), ``minArea`` (mm²) and ``limit`` (1 to 500, 50).

    The reply is ``total`` (the faces of the parts looked at), ``matched`` (those the filters keep) and ``faces``, the
    largest ``limit`` of those, largest first, and of one area in the order of the parts and their numbers. Each has its
    ``ref`` (``part/F<i>``), and ``type``, ``area``, ``areaExact`` and ``centre``, and what ``face`` tells of which way
    it goes: a plane its ``normal``, a cylinder, a cone and a torus their ``axis``, a cylinder and a sphere their
    ``radius``. A direction keeps the planes whose normal is within ``within`` of it, and the surfaces with an axis that
    runs within that of it, either way.
    """
    from build123d import Face

    layout = args.get("layout")
    if not isinstance(layout, str):
        raise QueryError("bad_request", "faces needs args.layout, a string")
    need_layout(shapes, layout)
    names = _names(shapes, layout, args.get("parts"))
    direction = _direction(args.get("direction"))
    within = _number(args, "within", WITHIN, 0, 90)
    least = _number(args, "minArea", 0.0, 0, math.inf)
    limit = args.get("limit", LIMIT)
    if not isinstance(limit, int) or isinstance(limit, bool) or not 1 <= limit <= MOST:
        raise QueryError("bad_request", f"faces takes args.limit, a whole number from 1 to {MOST}")
    nearly = math.cos(math.radians(within)) - 1e-9

    total, found = 0, []
    for name in names:
        shape = need_part(shapes, layout, name)
        for index, topods in enumerate(topo.faces(shape)):
            total += 1
            one = Face(topods)
            type = face.type_of(one)
            centre = one.center()
            way = face.way_of(one, type, centre)
            if direction is not None and not _along(way, direction, nearly):
                continue
            area = extent.area_at_a_glance(topods)
            if area.value < least:
                continue
            told = {"ref": f"{name}/F{index}", "type": type, "area": area.value, "areaExact": area.exact, "centre": _xyz(centre)}
            found.append({**told, **way})
    # The sort keeps the order they were found in among those of one area, which a millionth of a mm² tells apart.
    found.sort(key=lambda one: -round(one["area"], 6))
    return {"total": total, "matched": len(found), "faces": found[:limit]}


def _names(shapes: dict[str, Any], layout: str, asked: Any) -> list[str]:
    if asked is None:
        return [key[len(layout) + 1 :] for key in shapes if key.startswith(f"{layout}:")]
    if not isinstance(asked, list) or not all(isinstance(name, str) for name in asked):
        raise QueryError("bad_request", "faces takes args.parts, args.parts is a list of part names")
    return asked


def _direction(asked: Any) -> list[float] | None:
    if asked is None:
        return None
    point = as_point(asked)
    length = 0.0 if point is None else math.hypot(*point)
    if point is None or length < 1e-9:
        raise QueryError("bad_request", "faces takes args.direction, three numbers that are not all 0")
    return [c / length for c in point]


def _number(args: dict[str, Any], key: str, default: float, low: float, high: float) -> float:
    value = args.get(key, default)
    if not _is_coordinate(value) or not low <= value <= high:
        upto = "" if math.isinf(high) else f" to {high:g}"
        raise QueryError("bad_request", f"faces takes args.{key}, a number from {low:g}{upto}")
    return float(value)


def _along(way: dict[str, Any], direction: list[float], nearly: float) -> bool:
    """Whether a face goes the way asked for: a plane by the way it faces, a surface with an axis by its line."""
    if "normal" in way:
        return sum(a * b for a, b in zip(way["normal"], direction)) >= nearly
    if "axis" in way:
        return abs(sum(a * b for a, b in zip(way["axis"]["direction"], direction))) >= nearly
    return False
