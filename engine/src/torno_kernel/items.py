"""What a model reads of another item of the project: ``from torno_items import read_item``.

``read_item("lid")`` is the solids of the item ``lid`` as its newest good build wrote them (``solids``), by part name,
each in that item's own frame. It is the shape as built, not where the item stands in the Assembly, and not what its
sources say: a change to ``lid``'s model builds this one again once ``lid`` has built. The id is a literal string, since
the app finds the items a part reads in the source (``main/reads.ts``) and builds none of them for what it cannot see.
"""

import json
from pathlib import Path
from typing import Any

from .solids import INDEX

# What the model being loaded was handed: the folder of the solids of each item it reads, by item id.
_handed: dict[str, str] = {}


class ReadError(Exception):
    """The item could not be read: said in words, as a model's own error is."""


def hand_over(reads: dict[str, str] | None) -> None:
    """The items the model about to be loaded reads. What an earlier load was handed is forgotten."""
    _handed.clear()
    _handed.update(reads or {})


def read_item(item: str) -> dict[str, Any]:
    """The parts of the item, by name: each a build123d shape, in the item's own frame."""
    from build123d import import_brep

    if not isinstance(item, str) or item not in _handed:
        raise ReadError(
            f"read_item({item!r}) is not an item this part reads: the id has to be written as a string in the call, "
            'such as read_item("lid"), because torno finds the items a part reads in its source, so that each is built '
            "before this part and again when it changes. An id made in code, such as a variable or an f-string, is not seen"
        )
    folder = Path(_handed[item])
    try:
        index = json.loads((folder / INDEX).read_text())
        return {part["name"]: import_brep(str(folder / part["file"])) for part in index["parts"]}
    except (OSError, ValueError, KeyError) as e:
        raise ReadError(f"{item} has no solids to read yet ({e}): it has to be built again") from e
