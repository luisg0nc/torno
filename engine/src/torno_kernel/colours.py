"""Each solid's colour: the one place the drawn scene (``glb.py``) and the STEP and 3MF files (``export.py``) take
their colours from.

build123d keeps a colour on the shape object (``shape.color``), not in the geometry. A compound made of ``children``
keeps theirs on them, and the solids it answers have none, so the children are walked. A solid's colour is its own,
else that of what holds it, as the model gave them. One the model gave none has its part's, out of ``PALETTE``
(``by_place``).

A child is matched to the compound's solids by their order, not by where it is: a compound that was moved leaves its
children where they were. Where the two do not count the same, the part's own colour is all that is told.
"""

from collections.abc import Collection, Iterable
from typing import Any

from . import topo
from .ocp import TopTools_IndexedMapOfShape

# Ten muted colours, in sRGB. Each stands at 3:1 or more off what a piece is drawn on in both of MOLDA's themes, which
# leaves them one narrow band of lightness, so they are told apart by hue, and none is near the accent's yellow, which
# is the selection's. A hue is far from the ones beside it in this order. ``tests/test_palette.py`` holds the first two.
PALETTE = (
    "#4d79ab",  # blue
    "#ae5647",  # clay
    "#4f825c",  # green
    "#7d63ab",  # violet
    "#3a817e",  # teal
    "#ab5474",  # rose
    "#5b7746",  # moss
    "#616ab8",  # indigo
    "#9e619e",  # plum
    "#34778d",  # petrol
)


def by_place(names: Iterable[str], references: Collection[str] = ()) -> dict[str, str]:
    """The colour of each part the model gives none, by its place among the model's: ``names`` in the model's order,
    layout by layout, where a name told again keeps its place, and so one colour in every layout. The ``references``
    (bought parts) are counted last, so that one more of them recolours nothing that is made. A part that has a colour
    of its own holds its place too: giving it one leaves the others' as they were."""
    told = dict.fromkeys(names)
    ordered = [name for name in told if name not in references] + [name for name in told if name in references]
    return {name: PALETTE[at % len(PALETTE)] for at, name in enumerate(ordered)}


def hex_of(shape: Any) -> str | None:
    """A shape's own colour as ``#rrggbb`` in sRGB, as build123d tells it; how see-through it is is not kept."""
    colour = getattr(shape, "color", None)
    if colour is None:
        return None
    return "#" + "".join(f"{round(min(max(c, 0.0), 1.0) * 255):02x}" for c in list(colour)[:3])


def _walk(shape: Any, inherited: str | None) -> list[str | None]:
    own = hex_of(shape) or inherited
    children = getattr(shape, "children", ())
    if children:
        return [colour for child in children for colour in _walk(child, own)]
    return [own] * len(topo.solids(shape))


def solid_colours(shape: Any, given: str | None = None) -> list[str | None]:
    """The colour of each of the part's solids, in the order of ``topo.solids``: the model's, else ``given``."""
    count = len(topo.solids(shape))
    told = _walk(shape, None)
    if len(told) != count:
        told = [hex_of(shape)] * count
    return [colour or given for colour in told]


def face_colours(shape: Any, given: str | None = None) -> list[str | None]:
    """The colour of each face, in the order of ``topo.faces``: its solid's. A face of no solid has the part's own.
    What the model gave none has ``given``."""
    faces = topo.faces(shape)
    told: list[str | None] = [hex_of(shape) or given] * len(faces)
    solids = topo.solids(shape)
    if not solids:
        return told
    numbered = TopTools_IndexedMapOfShape()
    for face in faces:
        numbered.Add(face)
    done: set[int] = set()
    for solid, colour in zip(solids, solid_colours(shape, given), strict=True):
        for face in topo.faces(solid):
            index = numbered.FindIndex(face) - 1
            # A face two solids share is the first one's.
            if index >= 0 and index not in done:
                told[index] = colour
                done.add(index)
    return told
