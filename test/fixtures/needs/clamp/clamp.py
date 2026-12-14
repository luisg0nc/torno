"""A clamp whose pieces are made in different ways, set in a row."""

from dataclasses import dataclass

from build123d import Box, Cylinder, Pos


@dataclass(frozen=True)
class Params:
    length: float = 50.0


def assembly(p):
    return {
        "base": Box(p.length, 30, 8),
        "arm_left": Pos(0, 40, 0) * Box(p.length, 10, 8),
        "jaw": Pos(0, 60, 0) * Box(20, 10, 8),
        "pin": Pos(0, 80, 0) * Cylinder(4, 30),
        "gasket": Pos(0, 100, 0) * Box(p.length, 30, 1),
        "knob": Pos(0, 130, 0) * Cylinder(10, 12),
    }
