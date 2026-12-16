"""What each flat and round face of a layout is: the ``surfaces`` query.

Main writes the answer into a build's folder (``faces.json``), so that the viewer can be given a size that is exact
with no engine running. A flat face is a plane (a point of it and its normal, out of the solid), a cylindrical one its
axis and radius, and both are in the object frame, as the parts are drawn. A face of any other type is left out.
"""

from typing import Any

from . import topo
from .queries import need_layout


def surfaces(shapes: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    """``args.layout``: ``parts``, by name, and in each the faces by number (``F<n>`` is ``n``), in their order."""
    layout = args.get("layout")
    need_layout(shapes, layout)
    parts = {}
    for key, shape in shapes.items():
        of, name = key.split(":", 1)
        if of != layout:
            continue
        found = ((str(index), _surface(face)) for index, face in enumerate(topo.faces(shape)))
        parts[name] = {index: told for index, told in found if told is not None}
    return {"parts": parts}


def _surface(face: Any) -> dict[str, Any] | None:
    # build123d comes from the user's workspace, so it is imported only here.
    from build123d import Face
    from OCP.BRepAdaptor import BRepAdaptor_Surface

    one = Face(face)
    kind = one.geom_type.name.lower()
    if kind not in ("plane", "cylinder"):
        return None
    try:
        centre = one.center()
        if kind == "plane":
            return {"type": "plane", "at": _out(centre), "normal": _out(one.normal_at(centre))}
        cylinder = BRepAdaptor_Surface(face).Cylinder()
        axis = cylinder.Axis()
        origin, along = axis.Location(), axis.Direction()
        direction = [along.X(), along.Y(), along.Z()]
        start = [origin.X(), origin.Y(), origin.Z()]
        # The point of the axis level with the face, which may be far from where the surface begins.
        level = sum((c - s) * d for c, s, d in zip((centre.X, centre.Y, centre.Z), start, direction, strict=True))
        at = [s + level * d + 0.0 for s, d in zip(start, direction, strict=True)]
        return {"type": "cylinder", "at": at, "direction": [d + 0.0 for d in direction], "radius": float(cylinder.Radius())}
    except Exception:
        # A face with no centre or no normal to give: as one that is neither.
        return None


def _out(vector: Any) -> list[float]:
    # Adding 0.0 turns -0.0 into 0.0.
    return [float(vector.X) + 0.0, float(vector.Y) + 0.0, float(vector.Z) + 0.0]
