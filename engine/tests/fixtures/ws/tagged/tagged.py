"""A block with a hole, a pin, and the faces and edges the model names: the fixture for tags(p, parts)."""

from dataclasses import dataclass

from build123d import Axis, Box, Cylinder, Pos


@dataclass(frozen=True)
class Params:
    size: float = 20
    # A feature that comes before the top in the kernel's order: with it the faces are numbered otherwise.
    notch: bool = False


def block(p):
    shape = Box(p.size, p.size, 10) - Pos(0, 0, 0) * Cylinder(3, 10)
    if p.notch:
        shape = shape - Pos(-p.size / 2, -p.size / 2, 5) * Box(4, 4, 4)
    return shape


def assembly(p):
    return {"block": block(p), "pin": Pos(40, 0, 0) * Cylinder(2, 10)}


def printables(p):
    return {name: Pos(0, 40 * i, 0) * shape for i, (name, shape) in enumerate(assembly(p).items())}


def tags(p, parts):
    shape = parts["block"]
    top = shape.faces().sort_by(Axis.Z)[-1]
    bore = shape.faces().filter_by(lambda f: f.geom_type.name == "CYLINDER")[0]
    return {
        "block": {
            "top": top,
            "bore": bore,
            "rim": [e for e in top.edges() if e.geom_type.name == "CIRCLE"],
            "ends": [shape.faces().sort_by(Axis.X)[0], shape.faces().sort_by(Axis.X)[-1]],
        }
    }
