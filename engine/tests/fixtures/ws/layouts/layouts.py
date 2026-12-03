"""A model with its two conventional layouts, the assembly and the print layout."""

from dataclasses import dataclass

from build123d import Box, Cylinder, Pos


@dataclass(frozen=True)
class Params:
    size: float = 10


def assembly(p):
    return {"plate": Box(40, 30, 4), "pin-a": Pos(10, 0, 8) * Cylinder(3, 12), "pin-b": Pos(-10, 0, 8) * Cylinder(3, 12)}


def printables(p):
    return {name: Pos(40 * i, 0, 0) * shape for i, (name, shape) in enumerate(assembly(p).items())}
