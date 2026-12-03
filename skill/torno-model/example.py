"""A worked example to start a model from: one part, a 20 mm cube with soft edges.

The model is one file: a ``Params`` class, and ``assembly(p)``, which answers
the parts by name. It is built again whenever it is saved.
"""

from dataclasses import dataclass

from build123d import Box, fillet


@dataclass(frozen=True)
class Params:
    size: float = 20.0
    rounding: float = 1.0


def assembly(p):
    cube = Box(p.size, p.size, p.size)
    return {"placeholder": fillet(cube.edges(), p.rounding)}
