"""``laid_out``: the pieces of the ``print`` layout as they lie on the bed, as a ``.glb`` the app's scene draws in place
of the build's (an alternate of the build).

The pieces are those ``printables(p)`` names. Where ``making.json`` says the way down of one, it is said of the part as
the drawn layout has it (``assembly``), which is not the frame of ``printables(p)``: so that part is what is laid, turned
until that way is -Z. A piece that is not that part (no part of its name there, or one with another volume or another
number of faces: the model prints something else) lies as the model prints it, as does a piece with no way down said.
Each is put on the bed, z = 0, in rows along X in the model's order, ``arrange.GAP`` apart, as wide as the bed at most,
and the whole is put about the Z axis. All of it is in the item's frame, millimetres, in the colours of the build.
"""

import math
from typing import Any

import numpy as np

from . import arrange, glb, tess, topo
from .queries import QueryError, WithBlob, as_point

PRINT = "print"
# How far, of the larger, two volumes may be apart and be the same part's.
_SAME_VOLUME = 1e-3


def laid_out(shapes: dict[str, Any], args: dict[str, Any], kept: dict[Any, Any]) -> WithBlob | dict[str, Any]:
    """Answer ``laid_out``: ``downs``, by part name a direction that points at the bed, and ``bed``, the bed's
    ``[x, y]`` in mm or null.

    ``{"pieces": names, "turned": names laid by their way down, "boxes": by name, the box of each where it lies}``,
    with the ``.glb`` as the reply's blob; of a build that has no print layout beside the one it draws, no piece and no
    blob.
    """
    downs, bed = args.get("downs"), args.get("bed")
    if not isinstance(downs, dict):
        raise QueryError("bad_request", "laid_out needs args.downs, the ways down by part name")
    ways = {}
    for name, way in downs.items():
        point = as_point(way)
        length = math.hypot(*point) if point is not None else 0.0
        if not length > 0:
            raise QueryError("bad_request", f"laid_out: the way down of {name} is not three numbers that are not all zero")
        ways[name] = [c / length for c in point]
    if bed is not None and not (
        isinstance(bed, list) and len(bed) == 2 and all(isinstance(n, (int, float)) and 0 < n < 1e6 for n in bed)
    ):
        raise QueryError("bad_request", "laid_out: args.bed is the bed's [x, y] in mm, two numbers above 0, or null")

    drawn = next(iter(shapes), "").partition(":")[0]
    names = [key.partition(":")[2] for key in shapes if key.startswith(f"{PRINT}:")]
    if drawn == PRINT or not names:
        return {"pieces": [], "turned": [], "boxes": {}}

    pieces, colours, turned = {}, {}, []
    for name in names:
        key, whole = f"{PRINT}:{name}", f"{drawn}:{name}"
        shape = None
        if name in ways and whole in shapes and _same_part(shapes, whole, key, kept):
            key, shape = whole, _turned(shapes[whole], ways[name])
            turned.append(name)
        pieces[name] = tess._flat(shapes[key]) if shape is None else shape
        colours[name] = kept["colours", key]
    arranged = _arranged(pieces, None if bed is None else float(bed[0]))
    boxes = {}
    for name, shape in arranged.items():
        low, high = tess.part_box(shape)
        boxes[name] = {"min": low, "max": high}
    return WithBlob({"pieces": names, "turned": turned, "boxes": boxes}, _drawn(arranged, colours))


def _same_part(shapes: dict[str, Any], whole: str, piece: str, kept: dict[Any, Any]) -> bool:
    a, b = kept["volume", whole].value, kept["volume", piece].value
    return abs(a - b) <= _SAME_VOLUME * max(a, b) and len(topo.faces(shapes[whole])) == len(topo.faces(shapes[piece]))


def _turned(shape: Any, down: list[float]) -> Any:
    """The part turned so that ``down`` is -Z."""
    from build123d import Location
    from OCP.gp import gp_Dir, gp_Quaternion, gp_Trsf, gp_Vec

    turn = gp_Trsf()
    way = gp_Dir(*down)
    turn.SetRotation(gp_Quaternion(gp_Vec(way.X(), way.Y(), way.Z()), gp_Vec(0, 0, -1)))
    return tess._flat(shape).moved(Location(turn))


def _arranged(pieces: dict[str, Any], width: float | None) -> dict[str, Any]:
    """Each piece on z = 0, in rows along X no wider than ``width``, the whole about the Z axis. With no bed's width,
    the rows are as wide as makes the whole about square."""
    from build123d import Location

    boxes = {name: tess.part_box(shape) for name, shape in pieces.items()}
    spans = {name: [high[i] - low[i] for i in range(2)] for name, (low, high) in boxes.items()}
    if width is None:
        covered = sum((x + arrange.GAP) * (y + arrange.GAP) for x, y in spans.values())
        width = max(1.2 * math.sqrt(covered), *(x for x, _ in spans.values()))
    corners: dict[str, tuple[float, float]] = {}
    x = y = deep = wide = 0.0
    for name, (across, along) in spans.items():
        if x > 0 and x + across > width + 1e-6:
            x, y, deep = 0.0, y + deep + arrange.GAP, 0.0
        corners[name] = (x, y)
        wide, deep = max(wide, x + across), max(deep, along)
        x += across + arrange.GAP
    whole = (wide, y + deep)
    moved = {}
    for name, shape in pieces.items():
        low = boxes[name][0]
        shift = [corners[name][i] - whole[i] / 2 - low[i] for i in range(2)] + [-low[2]]
        moved[name] = shape.moved(Location(tuple(shift)))
    return moved


def _drawn(pieces: dict[str, Any], colours: dict[str, list[str]]) -> bytes:
    """The ``.glb`` of the pieces, written as a build's is (``glb.of_scene``)."""
    blob = bytearray()
    parts = []
    for name, _, mesh, loc, _, _ in tess._tessellate(pieces):
        buffers = {}
        for key, (source, dtype) in tess._BUFFERS.items():
            buffers[key] = tess._append(blob, np.ascontiguousarray(mesh[source]).astype(dtype, copy=False).ravel())
        loc = {"t": [float(n) for n in loc[0]], "q": [float(n) for n in loc[1]]}
        parts.append({"name": name, "layout": PRINT, "loc": loc, "mesh": buffers, "faceColours": colours[name]})
    data, _, _ = glb.of_scene({"layouts": [PRINT], "parts": parts}, bytes(blob))
    return data
