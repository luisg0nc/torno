"""Parts whose names no ref could carry as they are: what the engine's node names are tested on."""

from build123d import Box, Pos

NAMES = [
    "top lid\tof\ufeffit",
    "in/out",
    "n" * 70,
    "n" * 61,
    "",
    "a-b-2",
    "a b",
    "a/b",
]


class Params:
    pass


def assembly(p):
    return {name: Pos(20 * i, 0, 0) * Box(10, 10, 10) for i, name in enumerate(NAMES)}


def printables(p):
    # Two of the same names in the other layout, in another order: a name keeps its node in every layout.
    return {name: Pos(20 * i, 30, 0) * Box(10, 10, 10) for i, name in enumerate(["a/b", "in/out"])}
