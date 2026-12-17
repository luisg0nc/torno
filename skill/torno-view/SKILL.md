---
name: torno-view
description: How to look inside a torno part, cut by a plane or with its parts drawn apart, with `torno_view` and `torno_section`. Use when you need to see a wall, a cavity or a fit that is hidden from outside, when you want to show the person one, and when you want the outline or the area of a cut in numbers.
---

# Looking inside a part

You can cut a part open or draw its parts apart. Both only change the picture. Nothing is rebuilt, and every ref,
position and measure stays that of the part as assembled.

## `mcp__molda__torno_view`

It takes `item` (`{"item": "box", "section": …}`) as the other torno tools do, with `ref` a name in it (`lid`), or
`view` as `look` does (`box`, `box/scene` or `assembly`) and an optional `ref` to frame, and one of:

| Argument | What it does |
|---|---|
| `section` | `{"axis": "x", "at": 12}` cuts at x = 12 mm and takes away what is beyond it along the axis. `{"at": [0, 0, 3], "normal": [0, 1, 1]}` cuts by any plane and takes away the side the normal points to. `null` shows the part whole. |
| `explode` | An amount from 0 to 1, or `{"amount": 0.5, "axis": "z", "scale": 2}`. The axis is `centre` (the default), `x`, `y` or `z`, and the scale goes from 0.25 to 4. |

All numbers are in mm in the item's own frame, not the project's. With `assembly`, give `item` or a `ref` of the part you mean.
Asking for a section and an explode together is refused.

Without `show` you get a picture, and the person's view stays as it was. With `show: true` the person is taken there
and the cut or the explode is set in their window. The view says so on a chip, which takes it off. Their own Section (S)
also takes your cut off. On the part's page their Explode (E) does too, and it replaces your explode with theirs. Show
it when you want them to look at something you are talking about. For your own checks, take a picture.

An explode needs two parts or more. Parts that share a centre don't move apart from it, so give an axis.

## As printed

A part whose model has `printables(p)` beside `assembly(p)` can also be seen as printed. Each piece of `printables(p)`
is on the bed, at z = 0, apart from the others. Where `making.json` has a `print.down` for a piece that is the same
part as in `assembly(p)` (the same name, volume and number of faces), it's laid with that side down. Any other piece
lies as `printables(p)` has it. The bed's outline is drawn when its size is known (`torno-making`).

The person picks it with the Layout tool in the bar on the part's view, a choice of the Assembly and As printed. To see
it yourself, call `mcp__molda__look` with the part's 3D view and `alternate: "printables"`. It's only for looking
at. It has no refs, so nothing in it is selected, and `torno_view`, `torno_section` and `torno_measure` are of the
assembly. The person's Section cuts it too, their Measure reads it from the mesh (`≈`), and Explode has nothing to move
apart there.

A model with one layout has none. If the person says a part has no print layout and asks for one, write
`printables(p)`.

## `mcp__molda__torno_section`

It takes `item`, a `plane` in the same two forms and an optional `scan`. It answers in words, from the exact geometry
of the last good build: for each part, how many loops the plane cuts and their area. A hole counts as a loop of its
own, and the area is what is left of material. A part that isn't a solid has outlines only.

With `scan`, the id of a mesh item (a scan or a model), it also says where the same plane crosses the mesh, in the
part's frame. Both the part and the mesh have to be placed, and the mesh imported. It's refused for a build with a part torno moved for
display. Those numbers are marked `≈`, and the answer says how the scan was placed. `torno-scans` has more on what a
scan can tell you.

Use it for a number, such as the area of a cross-section or whether a plane meets a part at all. For a wall or a gap,
`torno_measure` gives the exact size.
