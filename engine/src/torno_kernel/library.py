"""torno's library: the standard parts of bd_warehouse, searched and described for a person and for the agent, and a
picture of one at a size torno picks.

An entry is a family: one class of bd_warehouse (a socket head cap screw, a deep groove ball bearing, a slip-on flange),
which a model makes at a size it asks for. Nothing here is a part of a project. The families come from the six modules
as they are, so the lock's version of bd_warehouse is the one that says what there is; ``describe`` says the parameters
of a family in words, from the class itself.
"""

from __future__ import annotations

import ast
import inspect
import re
import sys
from dataclasses import dataclass
from typing import Any, Callable

# The six modules, in the order the library lists them, with the heading of each kind of family.
MODULES = ("fastener", "bearing", "flange", "pipe", "thread", "sprocket")

# Seen first among their kind: the ones a model asks for most.
FIRST = (
    "SocketHeadCapScrew",
    "HexHeadScrew",
    "ButtonHeadScrew",
    "CounterSunkScrew",
    "SetScrew",
    "HexNut",
    "HeatSetNut",
    "PlainWasher",
    "SingleRowDeepGrooveBallBearing",
    "SlipOnFlange",
    "IsoThread",
)

# Words a person says that the class names do not.
ALSO = {
    "Screw": "bolt",
    "Nut": "nut",
    "Washer": "washer",
    "Bearing": "bearing ball roller",
    "Flange": "flange pipe",
    "Pipe": "pipe tube",
    "Thread": "thread screw",
    "Sprocket": "chain sprocket gear",
}

ENDS = ("Screw", "Nut", "Washer", "Bearing", "Flange", "Pipe", "Thread", "Sprocket")
HEADINGS = {
    "Screw": "Screws",
    "Nut": "Nuts",
    "Washer": "Washers",
    "Bearing": "Bearings",
    "Flange": "Flanges",
    "Pipe": "Pipes",
    "Thread": "Threads",
    "Sprocket": "Sprockets",
}
KIND_ORDER = {kind: n for n, kind in enumerate(ENDS)}

# What build123d objects all take, and what a person need not be told about each.
COMMON = {
    "rotation": "rotation: (x, y, z) in degrees, as for any build123d object",
    "align": "align: where the origin lies, as for any build123d object",
    "mode": "mode: as for any build123d object; leave it",
}

# What the parameters mean, for those a name does not say.
MEANING = {
    "hand": "thread hand",
    "simple": "true draws the thread as a plain cylinder: quick, and enough unless the thread itself matters",
    "external": "true for a thread on a shaft, false for one in a hole",
    "path": "an Edge or a Wire that the pipe follows",
    "end_finishes": "how each end of the thread finishes: raw, square, fade or chamfer",
    "interference": "mm the thread overlaps what it is cut in",
    "manufacturing_compensation": "mm added to the thread to make up for a printer's error",
    "num_teeth": "number of teeth",
    "chain_pitch": "mm between two rollers",
    "roller_diameter": "mm",
    "bolt_circle_diameter": "mm; 0 for no mounting holes",
    "num_mount_bolts": "number of mounting holes",
    "mount_bolt_diameter": "mm",
    "bore_diameter": "mm; 0 for none",
    "thickness": "mm",
    "clearance": "mm",
    "face_type": "the face of the flange",
    "flange_class": "pressure class",
    "nps": "nominal pipe size, in inches, as text",
    "material": "pipe material",
    "identifier": "schedule or type of the pipe",
    "socket_clearance": "mm of room in a hex head's socket",
}
LENGTHS = {"length", "major_diameter", "pitch"}


@dataclass(frozen=True)
class Family:
    id: str
    module: str
    cls: type
    kind: str
    order: int

    @property
    def name(self) -> str:
        return sentence(self.cls.__name__)

    @property
    def group(self) -> str:
        return HEADINGS[self.kind]


def sentence(camel: str) -> str:
    """``SocketHeadCapScrew`` as "Socket head cap screw"."""
    words = re.sub(r"(?<=[a-z0-9])(?=[A-Z])", " ", camel).split()
    return " ".join(word.lower() if n else word for n, word in enumerate(words))


# The kind of what each module but the fasteners makes, and the bases a class is not a family of.
MODULE_KIND = {"bearing": "Bearing", "flange": "Flange", "pipe": "Pipe", "thread": "Thread", "sprocket": "Sprocket"}
BASES = {"Screw", "Nut", "Washer", "Bearing", "Flange", "Thread"}


def _kind_of(module: str, name: str, value: Any) -> str | None:
    """The kind of family a class of the module is, or None for a base, a hole to cut or a helper."""
    if not inspect.isclass(value) or value.__module__ != f"bd_warehouse.{module}" or inspect.isabstract(value):
        return None
    if name in BASES or name.startswith("_"):
        return None
    if module == "fastener":
        from bd_warehouse import fastener

        return next((kind for kind in ("Screw", "Nut", "Washer") if issubclass(value, getattr(fastener, kind))), None)
    kind = MODULE_KIND[module]
    return kind if name.endswith(kind) else None


_families: list[Family] | None = None


def families() -> list[Family]:
    """Every family of the six modules, the ones asked for most first within their kind."""
    global _families
    if _families is None:
        import importlib

        found = []
        for module in MODULES:
            loaded = importlib.import_module(f"bd_warehouse.{module}")
            for name, value in vars(loaded).items():
                if (kind := _kind_of(module, name, value)) is not None:
                    found.append((module, name, value, kind))
        found.sort(key=lambda one: (KIND_ORDER[one[3]], FIRST.index(one[1]) if one[1] in FIRST else len(FIRST), one[1]))
        _families = [Family(f"{m}/{n}", m, c, k, order) for order, (m, n, c, k) in enumerate(found)]
    return _families


def family(id: str) -> Family:
    for one in families():
        if one.id == id:
            return one
    raise KeyError(f"the library has no entry {id!r}")


# What a class says of itself.


def _types(cls: type) -> list[str]:
    try:
        return sorted(cls.types())
    except Exception:
        return []


def _sizes(cls: type, type_: str | None) -> list[str]:
    try:
        return list(cls.sizes(type_)) if type_ is not None else list(cls.sizes())
    except Exception:
        return []


def _summary(cls: type, limit: int = 600) -> str:
    """The first paragraph of the docstring, on one line."""
    doc = inspect.getdoc(cls) or ""
    own = sentence(cls.__name__).lower()
    paragraphs = [re.sub(r"\s+", " ", one).strip() for one in re.split(r"\n\s*\n", doc.strip())] if doc.strip() else []
    # A title that only repeats the name tells nothing; the paragraph after it does.
    text = next((one for one in paragraphs if one and one.lower().rstrip(".:") != own), sentence(cls.__name__))
    return text if len(text) <= limit else text[: limit - 1].rsplit(" ", 1)[0] + "…"


def _first_sentence(text: str, limit: int = 120) -> str:
    one = re.split(r"(?<=[.!?])\s", text, maxsplit=1)[0]
    return one if len(one) <= limit else one[: limit - 1].rsplit(" ", 1)[0] + "…"


def _diameter(size: str) -> str:
    """``M5-0.8`` as ``m5``: the word a person says for it."""
    return size.split("-")[0].lower()


def _line(one: Family) -> str:
    types = _types(one.cls)
    every = sorted({size for type_ in types for size in _sizes(one.cls, type_)}, key=_size_key) if types else []
    say = _first_sentence(_summary(one.cls))
    own = sentence(one.cls.__name__)
    # A docstring that only repeats the name adds nothing.
    head = f"{own}." if say.lower().rstrip(".") == own.lower() else say
    parts = [head]
    if types:
        parts.append(f"Types: {', '.join(types)}.")
    if every:
        parts.append(f"Sizes {every[0]} to {every[-1]}." if len(every) > 1 else f"Size {every[0]}.")
    return " ".join(parts)


def _size_key(size: str) -> tuple[float, str]:
    match = re.match(r"M?(\d+(?:\.\d+)?)", size.replace("#", ""))
    return (float(match.group(1)) if match else 0.0, size)


def _words(one: Family) -> set[tuple[str, int]]:
    """The words a family answers to, each with how much a match on it counts."""
    found: dict[str, int] = {}

    def add(text: str, weight: int) -> None:
        for word in re.findall(r"[a-z0-9]+(?:\.[0-9]+)?", text.lower()):
            found[word] = max(found.get(word, 0), weight)

    add(sentence(one.cls.__name__), 4)
    add(one.cls.__name__, 4)
    add(ALSO.get(one.kind, ""), 3)
    add(one.module, 3)
    for type_ in _types(one.cls):
        add(type_, 2)
        found.setdefault(type_.lower(), 2)
    for type_ in _types(one.cls) or [None]:
        for size in _sizes(one.cls, type_):
            found.setdefault(_diameter(size), 2)
    return set(found.items())


_indexed: dict[str, dict[str, int]] = {}


def _index(one: Family) -> dict[str, int]:
    if one.id not in _indexed:
        _indexed[one.id] = dict(_words(one))
    return _indexed[one.id]


def _score(one: Family, tokens: list[str]) -> int:
    """0 where a word of the query matches nothing of the family: every word has to."""
    index = _index(one)
    total = 0
    for token in tokens:
        singular = token[:-1] if len(token) > 3 and token.endswith("s") else token
        best = 0
        for word, weight in index.items():
            if word in (token, singular):
                best = max(best, weight + 1)
            elif len(singular) >= 3 and word.startswith(singular) and not re.fullmatch(r"m\d.*", singular):
                best = max(best, weight)
        if best == 0:
            return 0
        total += best
    return total


def search(query: str, limit: int) -> dict[str, Any]:
    tokens = re.findall(r"[a-z0-9]+(?:\.[0-9]+)?", query.lower())
    if tokens:
        scored = [(_score(one, tokens), one) for one in families()]
        matched = [one for score, one in sorted((s for s in scored if s[0]), key=lambda s: (-s[0], s[1].order))]
    else:
        matched = list(families())
    entries = [{"id": one.id, "name": one.name, "line": _line(one), "group": one.group} for one in matched[:limit]]
    return {"entries": entries, "more": max(0, len(matched) - limit)}


# The parameters, in words.


def _annotation(module: str, annotation: Any) -> str:
    text = annotation if isinstance(annotation, str) else (annotation.__name__ if inspect.isclass(annotation) else str(annotation))
    if re.fullmatch(r"[A-Za-z_]+", text):
        import importlib

        alias = getattr(importlib.import_module(f"bd_warehouse.{module}"), text, None)
        if alias is not None and not inspect.isclass(alias):
            text = str(alias)
    return text.replace("typing.", "")


def _choices(text: str) -> list[Any] | None:
    inside = re.fullmatch(r"(?:Literal)\[(.*)\]", text.strip())
    if inside is None:
        return None
    try:
        values = ast.literal_eval("[" + inside.group(1) + "]")
    except (ValueError, SyntaxError):
        return None
    return values if isinstance(values, list) else None


def _plain(value: Any) -> str:
    return str(value)


def _listing(values: list[str], most: int = 24) -> str:
    if len(values) <= most:
        return ", ".join(values)
    return f"{', '.join(values[: most - 4])}, …, {', '.join(values[-3:])} ({len(values)} in all)"


def _unit(name: str) -> str:
    return "mm" if name in LENGTHS or name.endswith("_diameter") or name.endswith("height") else ""


def _parameters(one: Family) -> list[str]:
    cls = one.cls
    parameters = [p for name, p in inspect.signature(cls.__init__).parameters.items() if name != "self"]
    types = _types(cls)
    type_name = next((p.name for p in parameters if p.name in ("fastener_type", "bearing_type")), None)
    lines = []
    common = []
    for p in parameters:
        if p.name in COMMON:
            common.append(p.name)
            continue
        text = _annotation(one.module, p.annotation) if p.annotation is not inspect.Parameter.empty else ""
        choices = _choices(text)
        default = "" if p.default is inspect.Parameter.empty else f", default {_plain(p.default)}"
        meaning = MEANING.get(p.name, "")
        if p.name == "size" and types:
            per = "; ".join(f"for {t}: {_listing(_sizes(cls, t))}" for t in types)
            lines.append(f"- size, text, one of the sizes of the type chosen ({per}){default}")
            continue
        if p.name == "size":
            sizes = _sizes(cls, None)
            lines.append(f"- size, text{', one of ' + _listing(sizes) if sizes else ''}{default}")
            continue
        if p.name == type_name:
            lines.append(f"- {p.name}, one of {', '.join(types)}{default}")
            continue
        if choices is not None:
            lines.append(f"- {p.name}, one of {', '.join(_plain(c) for c in choices)}{default}" + (f"; {meaning}" if meaning else ""))
            continue
        unit = _unit(p.name)
        kind = "number" if text in ("float", "int") else ("true or false" if text == "bool" else text)
        what = f"{kind}{', in millimetres' if unit and text == 'float' else ''}"
        lines.append(f"- {p.name}, {what}{default}" + (f"; {meaning}" if meaning else ""))
    if common:
        lines.append(f"- {', '.join(common)}: as any build123d object takes them")
    return lines


def describe(id: str) -> dict[str, str]:
    one = family(id)
    cls = one.cls
    imported = f"from bd_warehouse.{one.module} import {cls.__name__}"
    example = _example(one)
    words = [
        f"{one.name}, a family of bd_warehouse's {one.module} module.",
        _summary(cls),
        f"Parameters (lengths in millimetres):",
        *_parameters(one),
        f"Make it with: {imported}; {example}",
        "It is a build123d Part in millimetres, with the thread or the shape drawn as bd_warehouse draws it. It carries no material in torno.",
    ]
    use = (
        f"Model it with bd_warehouse: `{imported}`, then `{example}`. "
        f"It is a build123d Part in millimetres: place it with a Location or `Pos(...) *`, and keep it a reference where it is bought, not made. "
        f"Ask the library to describe {one.id} again for the parameters and the sizes there are."
    )
    return {"words": "\n".join(words), "use": use}


# What each family is made with in a picture, and in the example `describe` gives.


def _middle(values: list[str]) -> str:
    return values[len(values) // 3] if values else ""


def _nearest(sizes: list[str], diameter: float) -> str:
    metric = [s for s in sizes if s.startswith("M")]
    pool = metric or sizes
    return min(pool, key=lambda s: abs(_size_key(s)[0] - diameter)) if metric else _middle(pool)


def _arguments(one: Family) -> dict[str, Any]:
    """The values the family is made with in its picture: a size of a hand's width, a screw 4 diameters long."""
    cls = one.cls
    types = _types(cls)
    parameters = inspect.signature(cls.__init__).parameters
    given: dict[str, Any] = {}
    chosen_type: str | None = None
    for name in ("fastener_type", "bearing_type"):
        if name in parameters:
            default = parameters[name].default
            chosen_type = default if default is not inspect.Parameter.empty and default in types else (types[0] if types else None)
            if chosen_type is not None and (parameters[name].default is inspect.Parameter.empty):
                given[name] = chosen_type
            elif chosen_type is not None:
                given[name] = chosen_type
    if "size" in parameters:
        sizes = _sizes(cls, chosen_type) if types else _sizes(cls, None)
        size = _nearest(sizes, 5.0) if one.kind in ("Screw", "Nut", "Washer") else _middle(sizes)
        given["size"] = size or "1/4"
        if "length" in parameters and parameters["length"].default is inspect.Parameter.empty:
            diameter = _size_key(given["size"])[0]
            given["length"] = float(max(6, round(4 * diameter / 2) * 2)) if given["size"].startswith("M") else 20.0
    for name, parameter in parameters.items():
        if parameter.default is not inspect.Parameter.empty or name in given or name == "self":
            continue
        text = _annotation(one.module, parameter.annotation)
        choices = _choices(text)
        if name == "nps":
            given[name] = "2" if choices and "2" in choices else (choices[len(choices) // 2] if choices else "1")
        elif name == "flange_class":
            given[name] = 150 if not choices or 150 in choices else choices[0]
        elif name in ("material", "identifier"):
            given[name] = choices[0] if choices else None
        elif name == "num_teeth":
            given[name] = 16
        elif name in ("major_diameter", "diameter"):
            given[name] = 10.0
        elif name == "thread_angle":
            given[name] = 30.0
        elif name == "pitch":
            given[name] = 1.5
        elif name == "length":
            given[name] = 12.0
        elif name == "path":
            given[name] = "a line"
    if one.kind == "Pipe":
        # Copper type K at 1 inch: the one the module draws with every material it lists.
        given = {"nps": "1", "material": "copper", "identifier": "K", "path": "a line"}
    # As the class lists them, so that an example reads as its signature does.
    return {name: given[name] for name in parameters if name in given}


LINE = "Edge.make_line((0, 0, 0), (0, 0, 50))"


def _example(one: Family) -> str:
    parts = [f"{name}={LINE if value == 'a line' else repr(value)}" for name, value in _arguments(one).items()]
    return f"{one.cls.__name__}({', '.join(parts)})"


def make(one: Family) -> Any:
    """The family at the size its picture is made at."""
    arguments = _arguments(one)
    if arguments.get("path") == "a line":
        from build123d import Edge

        arguments["path"] = Edge.make_line((0, 0, 0), (0, 0, 50))
    return one.cls(**arguments)


# Pictures.

GLB = "preview.glb"


def _glb_of(shape: Any, name: str) -> bytes:
    """A binary glTF of the shape, as a build of torno makes one (millimetres, Z up)."""
    from . import glb
    from .tess import build_scene

    scene, blob, _ = build_scene({"main": {name: shape}}, "preview.py")
    data, _, _ = glb.of_scene(scene, blob)
    return data


def preview(id: str, out: str) -> dict[str, str]:
    """Makes the family at the size it is shown at and writes its ``.glb`` into ``out``."""
    from pathlib import Path

    one = family(id)
    data = _glb_of(make(one), one.cls.__name__)
    (Path(out) / GLB).write_bytes(data)
    return {"glb": GLB}


def preview_part(dir: str, out: str) -> dict[str, str]:
    """A shelf part (``part.py`` with ``Params`` and ``body(p)``) at its own defaults, as a ``.glb`` in ``out``."""
    import importlib.util
    from pathlib import Path

    path = Path(dir) / "part.py"
    spec = importlib.util.spec_from_file_location("torno_shelf_part", path)
    if spec is None or spec.loader is None:
        raise ValueError("part.py cannot be read")
    module = importlib.util.module_from_spec(spec)
    # The shelf's copy is only read: Python must not leave bytecode beside it, whatever its environment says.
    before, sys.dont_write_bytecode = sys.dont_write_bytecode, True
    try:
        spec.loader.exec_module(module)
    finally:
        sys.dont_write_bytecode = before
    params = getattr(module, "Params", None)
    body: Callable[..., Any] | None = getattr(module, "body", None)
    if params is None or body is None:
        raise ValueError("part.py has no Params or no body(p)")
    shape = body(params())
    data = _glb_of(shape, "part")
    (Path(out) / GLB).write_bytes(data)
    return {"glb": GLB}
