---
name: torno-exports
description: STEP, STL and 3MF files of a torno part in MOLDA, for a CAD program, a slicer or a machine shop. Use when the person asks for a file of a part, for something to print or send to a shop, or why an export was refused.
---

# Files of a torno part

A part has three exports. `mcp__molda__export` with `item` and `export` makes one set from the newest good build, in a
numbered folder under `.molda/`, and answers where. `mcp__molda__exports` lists what has been made. The person can save
an export on the Export page, and MOLDA then writes its files to `exports/<item>/` under the same names each time.
torno writes no file anywhere else, so don't write exports from the model.

| `export` | Files | Options |
|---|---|---|
| `step` | `<item>.step`, or `<item>-<part>.step` for each part | `parts`: `all` (the default) or `each` |
| `stl` | `<item>-<part>.stl`, one for each part | `tolerance` in mm, 0.001 to 1 (0.01); `angle` in degrees, 0.5 to 45 (5) |
| `plate-3mf` | `<item>.3mf`, every part in it by its name | the same two |

- A STEP has the exact shapes, where the drawn layout has them. Give one to a machine shop or another CAD program.
- STL and 3MF are meshes made for the file. A bought part (a reference) and a part with no solid are in neither.
- A part printed with a `down` in `making.json` (see the torno-making skill) goes into STL and 3MF as it lies on the
  bed: turned so that `down` is -Z, with its lowest point at z 0. The middle of its box stays where it was in X and Y,
  so a part that was turned may now overlap its neighbor in a 3MF. The slicer's arrange sorts that out. A part with no
  `down` is written as it's drawn.
- Each file is read back and checked against the shapes. A file that fails stops the whole set, and the answer says
  what is wrong with it.

## When a file is refused

- "N solids that touch": an STL can't hold them. Fuse them in the model, or export 3MF.
- "about N triangles": the tolerance or angle is too fine. Ask for a coarser one.
- A part whose faces belong to no solid, or a shell that is open, can't be meshed. Fix the model. `torno_measure`
  helps find it.
- A build that is no longer kept, or sources that changed since it was built: build again, then export.
