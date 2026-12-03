---
name: torno-making
description: How a torno part is made, in `<item>/making.json` (process, material, the way a print lies on the bed, walls, infill), and what follows from it for wall thickness, holes and fits. Use before the first model of a part, when a part has no making.json, when the person says how or from what it is made, and when a build warns or errors about making.json.
---

# How a part is made

How a part is made decides its walls, its holes and its fits, so settle it before the first model. It is written in
`<item>/making.json`, beside the model. You write that file, as you write the model, and torno reads it at each build.
A change to it is a build.

## Settle it first

Before the first model of a part, settle:

- the process: `print`, `machined`, `sheet`, `cast` or `other`;
- the material;
- for a print: which face lies on the bed, how thick the walls are, and the infill.

Take what the person has already said, in the chat, a mark or the brief (`mcp__molda__brief`), and don't ask for it
again. For what they haven't said, ask once, as a question of the brief on the item. Call `mcp__molda__entry_add` with
`kind` set to `question` and a `text` that starts with the item's id and a colon, such as "box: Print it, and in what
material?". A question needs 2 to 6 `options` of at most 80 characters each. Say which one you are assuming, and label
a typical value as typical. Use this for how a part is made, and leave `AskUserQuestion` for what the `torno-model`
skill asks before a build.

The question waits for them in the brief and doesn't hold your turn. Don't wait for it. Write `making.json` with what you
assume, say in `note` what is assumed, and build. When the answer comes, change the file and whatever in the model
followed from it. A question that is already in the brief, open or answered, is not asked again.

When a part has to hold a load, the limite toolkit can check whether it is strong enough, if it is switched on.

## The file

```json
{
  "format": 1,
  "process": "print",
  "material": "PETG",
  "print": { "down": "-z", "walls_mm": 1.2, "top_bottom_mm": 0.8, "infill": { "percent": 20, "pattern": "gyroid" }, "layer_mm": 0.2 },
  "parts": { "lid": { "print": { "down": "+z" } } },
  "note": "Assumed: PETG. Printed on the lid's top face, so the snap lip has no overhang."
}
```

| Key | What it takes |
| --- | --- |
| `format` | `1` |
| `process` | `print`, `machined`, `sheet`, `cast` or `other` |
| `material` | 1 to 60 characters on one line |
| `print.down` | `+x`, `-x`, `+y`, `-y`, `+z`, `-z`, or three numbers that are not all zero |
| `print.walls_mm` | 0.1 to 20 |
| `print.top_bottom_mm` | 0 to 20 |
| `print.infill` | `percent` (0 to 100) and `pattern`: `grid`, `lines`, `triangles`, `cubic`, `gyroid`, `honeycomb`, `concentric` or `other` |
| `print.layer_mm` | 0.01 to 2 |
| `sheet.thickness_mm` | 0.1 to 50 |
| `bed` | `[x, y]` or `[x, y, z]` in mm, the printer's bed. At the top level only |
| `note` | text: what is assumed, and why |
| `parts` | by part name, any of the keys above except `format` and `parts` |

The top level says how every part is made. `parts` says only where one differs, key by key: in the example the lid is
PETG with the same walls and infill, put down on another face. A part's `infill` replaces the whole one. The names are
the parts' names as their refs say them (`box/lid` is `lid`).

`down` is the direction that points at the bed, in the part's frame as it is drawn, which is `assembly(p)` when the
model has it. It is not the frame of `printables(p)`. A lid drawn on top of its tub and printed upside down has `down`
`+z`. Keep `printables(p)` turned the same way.

The As printed view (`torno-view`) goes by `down` for each piece that is the same part as in `assembly(p)`. It draws
the bed's outline from `bed`, or without it from the fields `bed_x` and `bed_y` of `Params`. The rows of pieces are no
wider than that bed. Say the size only when the person gave it or a file does. Never invent a bed’s size.

A bought part from `references(p)` is not made by you. Give it `{ "process": "other" }` under `parts`, or torno looks
for its face on the bed too.

## What a build says of it

A mistake in the file never fails a build. The part still builds and is drawn, and each fault is a warning or an error
that names the field. Fix them as you would any other problem (`mcp__molda__builds` lists them).

- With no `making.json`, a build warns once, and the prompt names the part until you write the file.
- For each part printed with a `down`, torno looks for a flat face that lies on the bed that way. When there is none,
  the warning says so. Either `down` is wrong or the part has no flat side there. A part that rests on edges or on a
  curve needs another way down or a flat cut into it.
- A file with a `format` above 1 was written by a newer torno and is not read. Leave it as it is and tell the person.

## What follows for the model

The numbers below are typical ones, which may be wrong for the person's printer or shop. Each size is still a field of
`Params` (see `torno-model`), with `assumed:` or `derived:` in its comment until the person gives it. `making.json` does not
change the model. When you change one, check the other still agrees.

**Walls.** For a print, `walls_mm` is the thinnest wall to design. At a 0.4 mm nozzle the line is about 0.45 mm, so make
walls a multiple of it: 0.9, 1.35 or 1.8 mm. A wall under two lines is weak or empty. Keep ribs and pins 0.8 mm or
more, and floors and roofs at least `top_bottom_mm`. In sheet, every wall is `sheet.thickness_mm`, and a bend needs a
radius of about that. Cast parts want walls of an even thickness and a draft on the sides that leave the mould. In a
machined part an inside corner has at least the cutter's radius, and thin tall walls ring.

**Holes.** A printed hole comes out small, a horizontal one more than a vertical one, so add 0.1 to 0.2 mm to the
diameter. Give a horizontal hole in a wall a pointed or flat top, since a round top droops. A hole for a screw, an
insert, a nut or a magnet takes its size from that part's datasheet or from the person; the `build123d` skill lists
common ones. Never invent one.

**Fits.** A clearance is per side: a hole is the peg plus twice it. Typical gaps per side for a print:

| Fit | Per side |
| --- | --- |
| press | 0.05 to 0.10 mm |
| snug | 0.10 to 0.15 mm |
| sliding | 0.20 to 0.30 mm |
| loose | 0.30 to 0.50 mm |

A machined fit is much tighter and comes from a tolerance the person or a standard gives. Make each gap a named field of
`Params`, and measure it with `mcp__molda__torno_measure`. A gap that measures right in the model may still be wrong on
the printed part, so say it was built and measured. Don't say that it fits.

**The bed.** Overhangs past 45 degrees from vertical need support, so put down the face that leaves the fewest, and
chamfer under a ledge instead of rounding it. A print is weakest between its layers, so lay a clip or a hook with its
load along them. A chamfer of about 0.5 mm on the edge at the bed keeps the first layer's spread out of a fit.
