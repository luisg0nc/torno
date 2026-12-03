"""``solids``: the parts of the layout a build draws, written as files of their solids in a folder of the build, so that a
part of another item can read them (``items.read_item``).

Each part is a ``<node name>.brep`` in the item's own frame, millimetres, as ``tess.build_scene`` holds the shape: where
the item stands in the Assembly is the app's, and is not in them. ``index.json`` names them in the order of the layout.
"""

import json
from pathlib import Path
from typing import Any

from .queries import QueryError

INDEX = "index.json"


def read(folder: Any) -> dict[str, Any]:
    """The shapes ``solids`` wrote in a folder, by part key as a build's are (``<layout>:<name>``)."""
    if not isinstance(folder, str) or not folder:
        raise QueryError("bad_request", "args.solidsIn is a folder of solids, a string")
    # build123d comes from the user's workspace.
    from build123d import import_brep

    where = Path(folder)
    try:
        index = json.loads((where / INDEX).read_text())
        return {f"{index['layout']}:{part['name']}": import_brep(str(where / part["file"])) for part in index["parts"]}
    except (OSError, ValueError, KeyError, TypeError) as e:
        raise QueryError("bad_request", f"the solids kept of that build cannot be read: {e}") from e


def solids(shapes: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    """Answer ``solids``: ``layout``, the layout whose parts are written, and ``dir``, the folder they are written in.

    ``{"parts": names}``, the node names, in the layout's order."""
    layout, folder = args.get("layout"), args.get("dir")
    if not isinstance(layout, str) or not isinstance(folder, str) or not folder:
        raise QueryError("bad_request", "solids needs args.layout and args.dir, strings")
    names = [key.partition(":")[2] for key in shapes if key.partition(":")[0] == layout]
    if not names:
        raise QueryError("bad_request", f"the build has no layout {layout!r} to write the solids of")
    # build123d comes from the user's workspace, so OCP is imported only here.
    from OCP.BRepTools import BRepTools

    target = Path(folder)
    target.mkdir(parents=True, exist_ok=True)
    told = []
    for name in names:
        file = f"{name}.brep"
        if not BRepTools.Write_s(shapes[f"{layout}:{name}"].wrapped, str(target / file)):
            raise QueryError("bad_request", f"the solids of {name} could not be written")
        told.append({"name": name, "file": file})
    (target / INDEX).write_text(json.dumps({"format": 1, "layout": layout, "parts": told}, indent=2) + "\n")
    return {"parts": names}
