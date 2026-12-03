---
name: torno-params
description: The parameters of a torno part in MOLDA, the values the person tries in place of the model's own, and torno_try_params, which tries other values without changing anything. Use when the person asks what a size does or which value to take, before editing a field of Params to see what comes of it, or when a prompt says a part tries Params.
---

# Parameters of a torno part

The Parameters panel beside a part has one row for each field of the model's `Params`, as the last good build read it.
A row shows the field's name, where its value comes from, the value and its unit.

## What a row can do

- A `float`, an `int`, a `bool` and a `Literal` with a literal default can be tried. Any other field is shown as text,
  and so is one whose default is computed (`field(default_factory=...)` or an expression).
- The source is the first word of the field's comment, before a colon: `# person: wall they asked for`,
  `# assumed: 5 perimeters at 0.4 mm`, `# datasheet ssd1306.pdf: PCB`. The words are `brief`, `mark`, `scan`, `ref`,
  `object`, `datasheet`, `listing`, `measured`, `standard`, `person`, `derived` and `assumed`, plus `M3`, `S1` and a
  standard's number such as `ISO 15`. A number whose comment has none reads `no source`. Write one on every size.
- The unit is the field's `metadata={"unit": ...}`. Without it, a float is in millimetres and an int has none. `deg`
  shows as degrees, and `count` shows nothing.
- `metadata={"min": 1, "max": 6, "step": 0.1}` gives the field a range. The panel refuses a value outside it.
- Resting the pointer on a row for half a second tints the faces that value would move or change. It tries one nudged
  value and keeps nothing.

## The person's tries

When the person tries a value, torno builds the part with it. The model file is not changed, and torno never writes
it. The build is therefore not what the file says on its own. Each prompt tells you:

    box tries Params: wall=2.4 (file 2.0).

Measurements, checks and exports are of the build with the tried values. Keep that in mind when you read a size.

The file always wins. After a good build, torno drops a tried value whose field is gone, no longer takes it, or has a
new default in the file. The row says why until the person changes that field again. So if you edit a field's default,
the person's old try of it goes. To make a tried value the default, edit the default in the model when the person asks
for that.

Going back to an earlier build also puts back the values that build was made with.

## `mcp__molda__torno_try_params`

Use it to compare values before you edit the model, or to answer "what if the wall were 3 mm".

```json
{ "item": "box", "set": { "wall": 3 },
  "measure": [{ "kind": "bbox", "a": "lid" }, { "kind": "distance", "a": "lid", "b": "tub" }],
  "check": [{ "kind": "clearance", "a": "lid", "b": "tub" }, { "kind": "bed", "size": [256, 256, 256] }] }
```

- It builds the model as it is now with `set` on top of the person's tried values, and answers what changed in the
  parts, then each measurement and check.
- It changes nothing: not the model, not the person's values, not the build on screen. Say that its numbers are of a
  trial.
- It takes whole parts by name. A face or an edge belongs to a build, so a trial has none.
- `measure`: `bbox`, `volume`, `area`, `mass` (with `density`, g/cm³) and `distance` (needs `b`), at most 10.
- `check`: `overlap` and `clearance` take `a` and `b`; `mesh`, `overhang` (`angle`, 45 by default) and `thin` (`min`)
  take `a`; `interference` and `bed` (`size`) take neither; at most 10. `overhang`, `thin` and `bed` use the `print`
  layout if the model has one.
- It waits for a build of the part that is running. A trial can be refused for want of memory. Say so, and try again
  later.
