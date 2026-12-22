---
name: torno-dimensions
description: How a size of a torno part is held to the brief or only shown on it, with the `dimension` check and `torno_dimension_show`. Use when the person gives a size the model has to meet or agrees to one, when a dimension requirement fails or reads as not checked, and when you want a size drawn on the part.
---

# Dimensions

A dimension is a size measured on the part with its exact geometry. What you expect of it decides which kind it is.

| | A requirement | A shown size |
|---|---|---|
| Has | a target, a tolerance or both | neither |
| Kept | in the brief, with the `dimension` check | by torno, on the part |
| Made with | `mcp__molda__entry_add` | `mcp__molda__torno_dimension_show` |
| After a build | passes or fails | reads the new value |

Add a requirement only with a target or a tolerance that the person gave or agreed to. A number you picked yourself
isn't one, so show the size or ask them. They judge the part by the brief.

## A requirement

Call `mcp__molda__entry_add` with `kind` set to `requirement`, the item as its `scope`, a `text` and a `check`:

```json
{
  "kind": "requirement",
  "scope": "box",
  "text": "Inside width of the tub: 52 mm, within 0.5, as measured on the board",
  "check": { "check": "torno_dimension", "params": { "measure": "distance", "a": "box/tub/F7", "b": "box/tub/F9", "expected": 52, "tolerance": 0.5 } }
}
```

| Param | What it takes |
|---|---|
| `measure` | `distance`, `angle`, `radius`, `diameter` or `thickness` |
| `a` | a part, a face or an edge of the item, such as `box/tub/F7` |
| `b` | the other end, for `distance` and `angle` only |
| `point` | for `thickness` only: `[x, y, z]` on face `a`, in mm in the item's frame, where the wall is measured. Without it, at the face's centre |
| `expected` | the target, in mm, or in degrees for an angle |
| `tolerance` | how far off is allowed. Without it, 0.05 mm, or 0.1 degrees |

`expected` is always there. If the person gave only a tolerance, such as "keep this within 0.1", measure the size now
with `mcp__molda__torno_measure`, use that value as `expected`, and write it into the `text` with the build it came
from: "42.00 mm, within 0.10, as measured in #12". It is taken once. Don't change it to a later build's value to make a
check pass.

Name parts in the `text`, not faces. A part keeps its name, but a later build may give a face another number.

### Which tolerance

For a size the person states, take the tolerance from where the number came from, unless they give one:

| Where the size came from | Tolerance |
|---|---|
| Measured by hand, on the real object | 0.5 |
| A datasheet or a manual | 0.2 |
| A guess | 2 |

Those are mm, and degrees for an angle. For a size the design itself sets, such as a gap for a fit, leave the default
or use what `torno-making` says about the fit. Say in the `text` where the number came from.

Add one for each size the person gave that a face, an edge or two of them can carry, once the first build is good.
Keep to the sizes that decide whether it fits or works.

### Reading it

The check runs on each good build and reads like `Passing, 40.02 mm (40 ± 0.05)` or `Failing, 40.31 mm (40 ± 0.05)`.
A failing requirement of the person's is something they asked for, so change the model until it passes. Don't edit or
remove their entry. A value with `≈` is not exact.

When a build changes a face, the app follows it to its new number and rewrites the entry's refs. When there is no face
like it any more, the entry reads `Not checked`, with why, such as `Not checked: box/tub/F3 of #12 has no like in #13`.
That is not a failure, and nothing has been measured. If the entry is yours, find the face again (`mcp__molda__describe`,
`mcp__molda__torno_measure`) and edit the entry's check. If it is the person's, tell them which face is gone and ask.

## A shown size

`mcp__molda__torno_dimension_show` takes `item`, `measure`, `a` and, for a distance or an angle, `b`. It measures on
the last good build, draws the size on the part and keeps it there. It sets no target, shows no pass or fail, and adds
nothing to the brief. Use it to point at a size you are talking about. torno follows its faces from build to build, and
drops it when one of them is gone. An item holds 100 at most.

Only you add a shown size. The Checks panel lists the ones shown, each with "Remove".

The person measures with MOLDA's Measure (M) on the 3D view. When they keep a size of one torno part as a requirement,
the entry has this `dimension` check, so read it like one of yours. A wall they keep has a `point`.

## What can be measured

- `radius` and `diameter` need a cylindrical, spherical or toroidal face, or a circular edge.
- `thickness` is the wall at the centre of one flat or curved face, or at a requirement's `point`. When the centre is
  in a hole, give a `point` or measure a distance between two faces instead.
- `angle` is between flat faces, straight edges and the axes of round ones.
- A distance to a part that torno moved for display, because the parts overlapped as the model placed them, is refused.
  Give the model an `assembly(p)` that places them.
- Both ends are of one item.
