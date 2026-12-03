"""``face_prints``: what each face and edge of a layout is, to be held against the same ones of another build.

A value of the model's ``Params`` is nudged in a trial (a worker thrown away) and this is asked of the build on show
and told of the trial. Each face is told as a print: its type, area, centre, outward normal there and box, in the
object frame of the layout, in the kernel's order of faces (``topo.faces``). The kernel only tells what each build is;
comparing two answers is the toolkit's. The kernel never holds two builds.

A face's centre is its centre of mass, which need not be on it: of a rim it is in the hole, and of a cylinder on its
axis. So a print also has ``at``, a point that is on the face, with the outward normal there: what ``refind`` is asked
with to find the face again. Each edge has a print too, with the point half way along it.
"""

from typing import Any

from . import extent, queries, topo
from .queries import QueryError

# How near its centre a face has to be for the centre to be taken as a point of it.
_ON = 1e-6
# The grids of its parameters a face is sampled on for a point of its inside: the finer one only where the first found
# none, as on a thin ring.
_GRIDS = (9, 33)


def face_prints(shapes: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    """``{"parts": {name: [print, ...]}, "edges": {name: [print, ...]}}`` for the parts of ``args.layout``.

    A face's print is ``{"type", "area", "center", "normal", "box", "at", "atNormal"}`` (a normal is None where the
    face has none; ``box`` is ``[low, high]``). An edge's is ``{"type", "length", "box", "at"}``, with ``at`` None of
    an edge with no curve, such as a sphere's pole. Both are in the kernel's order (``topo``)."""
    layout = args.get("layout")
    if not isinstance(layout, str):
        raise QueryError("bad_request", "face_prints needs args.layout, a string")
    queries.need_layout(shapes, layout)
    prefix = f"{layout}:"
    parts: dict[str, list[dict[str, Any]]] = {}
    edges: dict[str, list[dict[str, Any]]] = {}
    for key, shape in shapes.items():
        if key.startswith(prefix):
            name = key[len(prefix) :]
            parts[name] = [_print(face) for face in topo.faces(shape)]
            edges[name] = [_edge_print(edge) for edge in topo.edges(shape)]
    return {"parts": parts, "edges": edges}


def _print(topods_face: Any) -> dict[str, Any]:
    from build123d import Face, Vector

    face = Face(topods_face)
    center = face.center()
    try:
        normal = queries._xyz(face.normal_at(center))
    except Exception:
        normal = None
    low, high = face.bounding_box().min, face.bounding_box().max
    middle = queries._xyz(center)
    at = _on_face(topods_face, middle)
    try:
        at_normal = queries._xyz(face.normal_at(Vector(*at)))
    except Exception:
        at_normal = None
    return {
        "type": face.geom_type.name.lower(),
        "area": extent.area_at_a_glance(topods_face).value,
        "center": middle,
        "normal": normal,
        "box": [queries._xyz(low), queries._xyz(high)],
        "at": at,
        "atNormal": at_normal,
    }


def _on_face(topods_face: Any, center: list[float]) -> list[float]:
    """A point of the face: its centre where that is on it, else one well inside it, else the one nearest its centre."""
    nearest = _nearest(topods_face, center)
    if nearest is not None and nearest[0] <= _ON:
        return center
    for grid in _GRIDS:
        found = _inside(topods_face, grid)
        if found is not None:
            return found
    return center if nearest is None else nearest[1]


def _nearest(topods_face: Any, point: list[float]) -> tuple[float, list[float]] | None:
    from OCP.BRepBuilderAPI import BRepBuilderAPI_MakeVertex
    from OCP.BRepExtrema import BRepExtrema_DistShapeShape
    from OCP.gp import gp_Pnt

    try:
        vertex = BRepBuilderAPI_MakeVertex(gp_Pnt(*point)).Vertex()
        extrema = BRepExtrema_DistShapeShape(vertex, topods_face)
        if not (extrema.IsDone() and extrema.NbSolution() >= 1):
            return None
        at = extrema.PointOnShape2(1)
        return float(extrema.Value()), [at.X() + 0.0, at.Y() + 0.0, at.Z() + 0.0]
    except Exception:
        return None


def _inside(topods_face: Any, n: int) -> list[float] | None:
    """Of the points of an ``n`` × ``n`` grid of the face's parameters that are inside it, the one with the most such
    points around it on every side, and of those the one nearest the middle of the grid; None when none is inside."""
    from OCP.BRepAdaptor import BRepAdaptor_Surface
    from OCP.BRepClass import BRepClass_FaceClassifier
    from OCP.BRepTools import BRepTools
    from OCP.gp import gp_Pnt2d
    from OCP.TopAbs import TopAbs_IN

    u0, u1, v0, v1 = BRepTools.UVBounds_s(topods_face)
    classifier = BRepClass_FaceClassifier()
    inside: dict[tuple[int, int], tuple[float, float]] = {}
    for i in range(n):
        for j in range(n):
            u = u0 + (u1 - u0) * (i + 0.5) / n
            v = v0 + (v1 - v0) * (j + 0.5) / n
            classifier.Perform(topods_face, gp_Pnt2d(u, v), 1e-7)
            if classifier.State() == TopAbs_IN:
                inside[(i, j)] = (u, v)
    if not inside:
        return None
    # How many rings of inside points surround each one: one at an edge of the grid or beside a point outside has none.
    depth = dict.fromkeys(inside, 0)
    ring = set(inside)
    rounds = 0
    while ring:
        rounds += 1
        ring = {
            (i, j)
            for i, j in ring
            if all((i + a, j + b) in ring for a in (-1, 0, 1) for b in (-1, 0, 1))
        }
        for at in ring:
            depth[at] = rounds
    middle = (n - 1) / 2
    best = min(inside, key=lambda at: (-depth[at], (at[0] - middle) ** 2 + (at[1] - middle) ** 2, at))
    point = BRepAdaptor_Surface(topods_face).Value(*inside[best])
    return [point.X() + 0.0, point.Y() + 0.0, point.Z() + 0.0]


def _edge_print(topods_edge: Any) -> dict[str, Any]:
    from build123d import Edge

    try:
        edge = Edge(topods_edge)
        low, high = edge.bounding_box().min, edge.bounding_box().max
        return {
            "type": edge.geom_type.name.lower(),
            "length": float(edge.length),
            "box": [queries._xyz(low), queries._xyz(high)],
            "at": queries._xyz(edge.position_at(0.5)),
        }
    except Exception:
        # An edge with no curve, such as a sphere's pole: its place in the order is kept, and nothing is found by it.
        return {"type": "none", "length": 0.0, "box": [[0.0, 0.0, 0.0], [0.0, 0.0, 0.0]], "at": None}
