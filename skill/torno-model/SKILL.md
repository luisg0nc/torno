---
name: torno-model
description: How to write a torno part in MOLDA, the item folder and its model file (Params, assembly, printables, make_<part>), how it is built, looked at and measured, with a template. Use before making or restructuring a part, or when a build of one fails with no scene or no model file.
---

# The model of a torno part

A torno part is an item of the project: a folder named by the item's id, with the model in `<item>.py` (the item
`box` has `box/box.py`). Make one with `mcp__molda__item_new`, `toolkit` `torno`, `kind` `part`; the person is asked
first. A new one's model file is empty, a few comment lines alone: it builds to nothing ("Nothing to show yet"), and
the item shows nothing until you write the model. `example.py`, beside this file, is a small worked model to start
from; the one under Template, further down, shows two parts that fit. A new item is not placed in the Assembly:
`mcp__molda__project` says which are not, and `mcp__molda__item_place` places one. `mcp__molda__project` lists the
items there are.

## What is an item of its own

Pieces designed together, which share `Params` and are checked against each other, are one item, such as a tub and its
lid. A thing that could be made, printed, replaced or reused on its own is an item of its own, and so is whatever
already exists. A lid that only ever fits its tub is not such a thing.

End a turn in which you modelled by naming the pieces of each item you made or changed, since the Map shows one card for
an item and the person can't see its pieces there.

What already exists and is not being made, such as a rig, a bought thing or a room, is an item of its own, placed in
the Assembly. Where there is a scan or a downloaded model of it, that is a mesh (skill `torno-scans`). Otherwise it is a
part whose model draws that thing alone, from the person's measurements. A part item holds only what is made, plus the
bought parts that go into it, such as an insert, a bearing or a board it carries.

To check that a printed piece clears an existing thing, use the host's link checks between the two items, not with an
`assert` that draws both in one script. Link them with `mcp__molda__link_add`, then add a requirement on the link with
`mcp__molda__entry_add` and a `check` of `clearance` (at least `mm` apart) or `fits-inside`, naming a ref of each item
("Seeing and measuring" says which ref to name). The check runs again after each build and when either item moves. A
mesh gives link checks nothing to read, so against a mesh use `mcp__molda__torno_scan_clash` and say what the mesh is.

## The other torno skills

Each of these covers one thing this skill leaves out:

- `torno-making`: how the part is made, in `making.json`, and what that means for walls, holes and fits.
- `torno-params`: the values the person tries in place of the file's, and trying others yourself.
- `torno-checks`: the model's own checks, checks for clashes and printing, and why a fillet or boolean failed.
- `torno-dimensions`: sizes the part has to meet, and sizes only shown on it.
- `torno-view`: looking inside a part, cut or with its parts drawn apart.
- `torno-scans`: meshes of real things, scanned or downloaded, and fitting a part against one.
- `torno-exports`: STEP, STL and 3MF files.
- `torno-shelf`: bought parts the person keeps across projects.

## Builds

MOLDA builds a part when a Python file in its folder is saved. Do not run the model yourself: build123d is not
installed where you can run it, and nothing needs to be.

- After an edit, call `mcp__molda__build_wait` (with `item`). It answers how the build ended: its verdict, and its
  problems when it failed.
- `mcp__molda__builds` lists the builds, newest first. With `item`, it also gives what the latest one printed: your
  `print()` output, and the traceback of a failed one.
- To see a value of the model, `print()` it (or `assert` it: a failed assert fails the build, with its traceback).
  Remove the `print` once it has served.
- A turn does not end while a build started in it runs, or after one failed that you have not answered: fix it, or say
  why it stays failed.
- After a failed build, the last good one stays on screen, marked stale.
- `<item>/<part>/F<i>` is a face by its number, and a new build numbers anew. Do not keep a number across an edit,
  and never write one into the model. A face that something will keep naming gets a tag instead (see "Tags").

## Seeing and measuring

- `mcp__molda__look` pictures a view for you: `assembly` (every item) or `<item>/scene` (one part), with `ref` to
  frame something. It leaves the person's view where it is.
- `mcp__molda__show` takes the person to a view. `mcp__molda__select` selects refs, so they see what you mean.
- `mcp__molda__torno_measure` measures the last good build with the exact geometry: `distance` and `angle` between `a`
  and `b`; `radius`, `diameter`, `thickness`, `bbox`, `volume`, `area` and `mass` of `a`. Give `item` as the other
  torno tools take it, and name the ends in it: `{"item": "box", "kind": "area", "a": "lid/F3"}`. A whole ref
  (`box/lid/F3`) works too, with or without `item`. An end is a ref, or
  `{"point": [x, y, z]}` in millimetres in the item's frame; at least one end of the two is a ref. A thickness is the
  wall at the centre of face `a`. Where the centre is not on the face (a hole or a ring), or you want the wall
  elsewhere, give `a` as `{"ref": "box/lid/F3", "point": [x, y, z]}`, the point on that face. Measure what matters
  instead of judging it from a picture, and say `≈` where the answer does.
- To find a face, start with `mcp__molda__torno_faces` (with `item`). One call lists the last build's faces, largest
  first, each with its ref, kind of surface, normal or axis, area and centre. Narrow it with `part`, `direction`
  (`+Z` for the faces that look up) and `minArea`. Don't ask about faces one number at a time.
- `mcp__molda__describe` says what one ref is, once you have it. `mcp__molda__marks` lists the pins the person put on
  things; `mcp__molda__mark_resolve` resolves one once what it asks for is done.

Never move a mesh out of sight to hide it. A scan or a downloaded model stands where the real thing is, and checks read
that place. If it is in the way, tell the person it is in the Assembly, and that they can switch it off there.

Refs are `<item>/<part>` for a part, `<item>/<part>/F<i>` for a face and `<item>/<part>/E<j>` for an edge. `<part>` is
the model's name for the part, with each white space and `/` turned into `-` and the whole cut to 60 characters, so
name parts plainly (`tub`, `lid`).

### Groups of parts

`groups(p)`, beside `assembly`, gathers parts the person thinks of as one thing, such as everything that makes up a
`lid` or a `drive`: a `dict` of group name to part names, with `Params()` as `assembly` takes it. A group is one level
deep, a part is in one group at most, and its name is no part's, has no `/` and is not like a mark's id (`M3`).

```python
def groups(p):
    return {"drive": ["motor", "bracket", "pulley"], "enclosure": ["tub", "lid"]}
```

A group is a node of the drawing with its parts under it, so the parts list shows it as a folder, hiding it hides all of
its parts, and Explode moves it as one body and keeps its parts as they sit. A click still lands on a part.

- A part's ref does not change when it joins a group, so its marks and checks stay.
- A group's ref is `<item>/<group>/*`, such as `box/drive/*`. It is the one ref with a `/` that lasts across builds, as
  a part's does, because the model gives the name.
- `mcp__molda__torno_faces` and `mcp__molda__torno_check` take a group where they take a part: `part`, `a` and `b` as `drive/*` or
  `drive`. A group stands for its parts, so a check of a group is one reading for each part (or each pair), up to 12.
- A group also goes in the model's `checks(p)` by its name (skill `torno-checks`).

### Tags

`tags(p, parts)`, beside `assembly`, names faces and edges so that a ref to one survives a rebuild. torno numbers faces
afresh in each build and only guesses at a face's number from its shape, so a face the model does not name can be lost
by an edit that moves it. `parts` is a copy of the dict `assembly` returned (the same shapes), and `tags` returns a
`dict` of part name to a `dict` of tag name to a face, an edge, or a list of them:

```python
def tags(p, parts):
    lid = parts["lid"]
    return {"lid": {"top": lid.faces().sort_by(Axis.Z)[-1], "bore": lid.faces().filter_by(GeomType.CYLINDER)[0]}}
```

Tag a face when a check, a study, a mark or a link will name it: the face a load or a fixed set of a limite study sits
on, the face a dimension or a clearance is measured from, the face a link lines up with. Do it before you name the
face anywhere, and take it from the shape the model made (`faces().sort_by(...)`, `filter_by(...)`), never from a
number.

- A tag name starts with a letter or `_`, then letters, digits, `_`, `.` or `-`. Faces and edges both take one.
- A tag's ref is `<item>/<part>/@<tag>`, such as `box/lid/@top`. It lasts across builds like a part's ref, since the
  model gives the name, and the build gives it the number it has now. Use it where you would use a face: `torno_measure`,
  `describe`, `select`, a limite study's `faces`, a link's check.
- A tag that names one face or edge stands for it. One that names several (a list) can be described and selected
  but not measured: the tool says which faces and asks for one.
- The 3D view lights, frames and picks a tag by its faces, and a click on a tagged face selects the tag. An edge is not
  drawn as a tag, and neither is a face on a model so large that the view's map has no room for it. `describe` and
  `torno_view` say what of a tag is not drawn; the tag is still good as a ref, and a pin on it may be refused.
- Take the shape from `parts` only. A face of another part, of a shape built before the part changed, or something that
  is not a face or an edge fails the build and names the tag, so a tag never points at the wrong face unnoticed.
- A part with no tags needs no entry. `tags` is read only in a model with a `Params` dataclass, as `groups` is.

A requirement on a link between two items is checked from one ref of each, so name the ref that has the shape the check
needs. A part gives its box, which is what something has to fit inside or keep clear of. A flat face gives its centre,
its normal and its outline (the outer edge alone, holes left out), so use one for what lines up with an opening or
fits inside it. A cylinder, such as the wall of a hole or a pin, gives its axis and a point on its surface. Edges give
nothing, and neither does the item's own ref. A face's number is its number in the last build only: tag the face a check names,
or after a change to the model look up which face is meant before you trust the check. A part torno moved for display cannot
be checked until `assembly(p)` places it.

## Before the first model

Before the first build of a part, and before a new feature that depends on something not given, settle what would
make the build wrong:

- how the thing is arranged or mounted: what it sits on or against, and which way it faces;
- which bought part it holds (a board, a switch, a battery), when the person neither named it nor gave its STEP file;
- how a drawing reads: whether a doodle's 2 cm is the gap or the outside, and which view it is;
- any size that decides fit or function and has no source: the parts it mates with, holes and fasteners, clearances,
  the overall size. A size has a source when the person gave it (in the chat or in the note of a mark) or when a file
  of the item says it. A size the person gave is not asked again.

Ask in one round, before you build, with `AskUserQuestion`, only what would change the build. For a size, one option
is a typical value labelled as typical ("0.2 mm per side, usual for PLA at a 0.4 mm nozzle"). The person may answer
"build with assumptions". What does not decide fit (a fillet, a chamfer, a wall) is an assumption they can change
afterwards in `Params`, not a question. If nothing would change the build, ask nothing. Never ask more than one round
for a change.

Then build with the answers. What is still unknown is built as assumed: a field of `Params` whose comment begins
`assumed:`, and your reply lists the assumptions.

## What the engine takes from the file

`<item>.py` is imported as a module, so its `if __name__ == "__main__":` block does not run. Other Python files of the
folder may be imported by it.

What several items share may go in the project's `common/` folder, beside the items' folders, and a model imports it as
`from common.parts.ec11.part import body`. Models from the standalone torno already do this. A model can't import any
other file of the project from outside its item's folder. A change to a `.py` or STEP file in `common/` builds every part again. MOLDA's history
keeps those files with each build, and `build_sources` with `shared: true` reads one. "Go back" writes a part's own files only: the person is told which files of `common/` differ, and they stay as they are. Links inside `common/` that lead out of the project aren't read.

The first convention it follows is used:

1. **`Params` with `assembly(p)` and/or `printables(p)` (or `printable(p)`).** `Params()` is made with no arguments
   and passed to each. Each returns a `dict` of part name to build123d shape (anything else fails the build).
   `assembly` is the parts as they are put together; `printables` is the parts as they are printed (flat side down,
   each on its own).
2. **Else `Params` with `make_<part>(p)` functions**, the module's own, each taking `p` alone: one part per function,
   named after it. Only what returns a solid is kept.
3. **Else the solid shapes at the top level of the module** (names not starting with `_`).

A file that gives no part fails the build, saying what it found.

**One of these is drawn and measured: `assembly` when the model has it.** `printables` is still built, so an error in
it fails the build. With both, the person can also look at the pieces as printed, and `mcp__molda__look` takes
`alternate: "printables"` (skill `torno-view`). A model with `printables` alone is drawn by that one; where its parts overlap, torno sets them side
by side for display, and then refuses a distance across parts it moved. Give such a model an `assembly(p)`.

**Reading another item.** `from torno_items import read_item`, then `read_item("lid")["lid"]` gives the solids of the
item `lid` as its newest good build made them. The id must be a string in the call: an id made in code is not seen, and
the build fails and says so. A mesh can't be read this way; use `mcp__molda__torno_scan_clash` and
`mcp__molda__torno_scan_deviation`; a link's check has nothing to read in a mesh either. torno builds that item first and
this one again after each of its builds. What you read of another item is its shape as built, not where it stands in the
Assembly, so a part is in the read item's own frame. Never read its sources. To check against something that exists and
is not made, make it a reference item, place it in the Assembly and use the link checks (`clearance`, `fits-inside`).

## References: bought parts

A bought part that goes into this one (a bearing it holds, a board it carries) may be put in the assembly with
`references(p)`, beside `assembly`. What the part only stands near or on is an item of its own ("What is an item of its
own"). It is called with the same `Params()` and returns a `dict` of name to a shape with a solid, in the frame of
the assembly. A reference is drawn and measured like a part, is left out of `printables`, and has no mass. Its name is
its own: not a part's, and with no `/`. A vendor's STEP file in the item's folder is read in the model:
`import_step(Path(__file__).parent / "reference" / "608zz.step")` (`from pathlib import Path`). Say where its place and
size come from in a comment of `Params`.

### Standard parts: search the library first

Before you model a screw, a nut, a washer, a bearing, a flange, a pipe, a thread or a sprocket by hand, search torno's
library of standard parts: `mcp__molda__library` with `toolkit` `torno`, `library` `warehouse` and a `query` such as
`M5 screw`. It answers the families that match, best first, and says "N more, narrow the search" when there are more.
Call it again with `entry` set to an id from the answer: it gives the parameters in words (the sizes there are, the
types, the lengths) and a line to write. A family is made at a size you ask for, in millimetres, and what it draws is
the part as the standard has it. `from bd_warehouse.fastener import SocketHeadCapScrew`, then
`SocketHeadCapScrew(size="M5-0.8", length=20, fastener_type="iso4762")`, is a shape with a solid. Put it in
`references(p)` where it is bought and goes into the part; it has no material in torno. A size the entry does not list
fails the build: read the entry again rather than guessing a size. If nothing in the library
fits, or the person keeps a better part on the shelf (skill `torno-shelf`), use that.

## Colour

Pieces are coloured for you. A part you give no colour gets one from torno's palette by its place in the model's order,
the same at every build, with bought parts (`references`) counted last. A new part put before others changes their
colours.

Set a colour only to say something, such as that a piece is bought, that it already exists, or what it is made of. Use
one colour for each such meaning across the project. The palette has no grey, so a neutral grey stands out for a bought
part. Never use a yellow, gold or amber near MOLDA’s accent (`#f5c400`): the selection is drawn in it, and a piece of
that colour looks selected.

Set it on the shape the part returns, `shape.color = Color("#3d7ea6")` (`from build123d import Color`). A move keeps it,
and the result of a cut or a fuse takes the first shape's colour. A part of several solids that need different colours
is `Compound(children=[a, b])`: `Compound(children=[a, b])` keeps each solid’s colour, while `Compound([a, b])` drops
them. torno can't check such a part against a mesh while it has more than one solid, so make each piece you will check
its own part. An assembly read from a STEP file keeps its components' colours.

Edges stay dark. STEP and 3MF exports carry the colours you see, the palette's included. An STL has none.

## Params is the one source of sizes

Every size, clearance and count is a field of `Params`, with a default; functions read `p.wall`, never a number written
inline. A change of size is then one edit, and the parts that must fit each other read the same field.

Every size says where it comes from: its comment begins with the source and a colon, and the rest says why. The sources
are `person` (said in the chat), `M<n>` (a mark), `file <name>`, `datasheet <name>`, `measured` (the person's own tape
or calipers), a standard (`ISO 15`, `DIN 912`), `derived` (worked out from other fields) and `assumed`. Tell the person
the assumed ones.

```py
wall: float = 2.0       # assumed: 5 perimeters at 0.4 mm
board_w: float = 55.2   # datasheet: ESP32-S3 DevKitC-1 v1.1
clearance: float = 0.2  # person: "0.2 per side"
```

Pass `p` on to helpers, and never make `Params()` inside a function. Lengths are millimetres and Z is up.

## Fit between parts

What must fit is checked in `assembly`: measure the gap with `torno_measure`, or assert it in the model, where a
failed assert fails the build. For two parts that must not share space, `(a & b).volume` is 0. A check that passes is
what was measured, not proof that the part is right.

## Template

```python
"""A box with a lid that sits on it."""

from dataclasses import dataclass

from build123d import Axis, Box, Location, Pos, Rot, fillet


@dataclass(frozen=True)
class Params:
    width: float = 60.0  # person: "about 60 by 40"
    depth: float = 40.0  # person: "about 60 by 40"
    height: float = 30.0  # assumed: not given
    wall: float = 2.0  # assumed: 5 perimeters at 0.4 mm
    lid_height: float = 4.0  # assumed: plate 2 mm plus a 2 mm lip
    clearance: float = 0.2  # person: "0.2 per side"
    rounding: float = 1.0  # assumed: a soft edge


def make_tub(p: Params):
    outer = Box(p.width, p.depth, p.height)
    inner = Pos(0, 0, p.wall) * Box(p.width - 2 * p.wall, p.depth - 2 * p.wall, p.height)
    tub = outer - inner
    return fillet(tub.edges().filter_by(Axis.Z), p.rounding)


def make_lid(p: Params):
    plate = Box(p.width, p.depth, p.wall)
    lip_w = p.width - 2 * p.wall - 2 * p.clearance
    lip_d = p.depth - 2 * p.wall - 2 * p.clearance
    lip = Box(lip_w, lip_d, p.lid_height - p.wall)
    # Rounded as the tub's inside is, or its square corners would reach into the tub's rounded ones.
    lip = Pos(0, 0, -(p.lid_height - p.wall) / 2 - p.wall / 2) * fillet(lip.edges().filter_by(Axis.Z), p.rounding)
    return plate + lip


def assembly(p: Params):
    """As put together: the lid on the tub."""
    tub = make_tub(p)
    lid = make_lid(p).moved(Location((0, 0, p.height / 2 + p.wall / 2)))
    assert (tub & lid) is None or (tub & lid).volume < 1e-6, "the lid runs into the tub"
    return {"tub": tub, "lid": lid}


def printables(p: Params):
    """As printed: each part flat on the bed."""
    return {
        "tub": make_tub(p),
        "lid": Rot(180, 0, 0) * make_lid(p),
    }
```

The `make_` functions here are only helpers, since the first convention wins.
