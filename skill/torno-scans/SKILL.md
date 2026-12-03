---
name: torno-scans
description: How meshes of real things (scans and downloaded models) work in torno, how to import and nudge one, what to ask about it with `torno_scans`, `torno_scan_clash` and `torno_scan_deviation`, and what is refused. Use when the project has a mesh, when a prompt names one, or when a part has to fit something real.
---

# Meshes: scans and models

A mesh is an item of torno's kind `scan`, such as `s1`. The person reads that kind as "Mesh". It stands for the real
thing or what is round it, and it is one of two things:

- A **scan** was measured from the real thing, with a phone or a 3D scanner. It is good to a few millimetres at best,
  it shows only what the camera saw, and nothing taken from it is exact.
- A **model** was drawn by somebody: a download, or a CAD export. It is that person's drawing of the thing and may
  itself be wrong. Never call a downloaded model a measurement, and never say a part fits the real thing because it
  fits a model.

`scan.json` says which, in `origin`: `"scan"` or `"model"`. With no `origin` it counts as a scan.

## Making one

The person imports one with New item on the Map, which asks for the file. It counts as a scan until they change "What it
is" on the mesh's panel. You can make one too, with `mcp__molda__item_new`, kind `scan` of torno, and the input
`{ "source": "<path>", "origin": "model" }`. Always set `origin`. If you don't know whether the file was scanned or
drawn, ask. A path that isn't absolute is taken from the project folder. `unit` (`mm`, `cm`, `m` or `in`) and `up` (`y`
or `z`) are optional. Leave them out and torno guesses from the format and the size, and says "assumed".

If a mesh has the wrong `origin`, tell the person. They change "What it is" on the mesh's panel, and that choice wins
over `scan.json`; `torno_scans` says which one it counts as.

torno reads `.glb`, `.gltf`, `.obj`, `.ply` and `.stl`, up to 2 GiB and 20,000,000 triangles, and draws at most
2,000,000. A point cloud has no triangles and is refused. The import is a job called `Import`, and it runs for 300 s at
most.

## Where the file is

The import copies the mesh into the item's folder, so the project holds all it needs. What the mesh needs beside it
comes too (an `.mtl` and its textures, a glTF's `.bin` and images, a PLY's texture), as long as each is an ordinary
file in the mesh's own folder or below it. The import's verdict names anything it didn't find. In `scan.json`,
`source` is then a path inside the item's folder, written with `/`, such as `room.stl`. The file it was copied from
isn't changed.

A mesh of 64 MiB or less is copied with nothing to ask. For a larger one, ask the person with `AskUserQuestion` before
you make the item, with the options "Copy it in" and "Leave it where it is", and put their answer in the input: `copy`
is `"in"` or `"leave"`. Say that a copy makes the project that much bigger, and that a file left outside is one the
project depends on, which anyone else who has the project won't have. Don't choose `leave` without asking. The
person's own import in the window always copies.

An older project's `scan.json` may name the file by an absolute path, or by a path from the project folder, and torno
still reads it. Where the panel or `torno_scans` says the mesh is outside the project, you may offer to bring it in.
When the person agrees, copy the file (and what it names beside it) into the item's folder and change `source` in
`scan.json` to its path there. The same bytes need no new import.

If the source file goes, the mesh stays drawn from what was imported. If the file's bytes change, nothing happens
until the person presses "Import again" on the mesh's panel. Only they can change the unit or the up axis after the
import.

A project that came from a standalone torno workspace may list scans in `.molda/torno/workspace/scans.json` that
aren't items yet. `torno_scans` lists them, each with the id and the input to make it with. Make one with
`mcp__molda__item_new`, and MOLDA asks the person about each. A new item isn't placed. The `frame` in that file is where the scan stood measured from its part, in the old app,
and `scale` is a factor MOLDA can't apply.

## Where it stands

A mesh stands where its item's frame puts it, like any item. The person places it on its Mesh panel with one of two
tools, which you can't use:

- Floor: three clicks on the mesh's floor, which is then level on z 0.
- Pairs: 3 to 8 points on the mesh, each with the same spot on a part. The fit never scales the mesh. It is called
  rough when it leaves the points more than 5 mm apart (RMS).

To nudge a placed mesh, use `mcp__molda__item_place` with a new frame. Say what you moved and why. A check of a part
against a mesh also needs the part placed.

Never move a mesh out of sight to hide it, whether far away, under the floor or inside a part. Its place says where the
real thing is, and every check reads it. If it is in the way, tell the person it is in the Assembly, and that they can
switch it off there.

## Asking about it

- `mcp__molda__torno_scans` lists each mesh with what it is, its source, how it was read and where it stands. Read it
  first.
- `mcp__molda__torno_scan_clash` with `{ "item": "box", "part": "tub", "scan": "s1" }` says which of the mesh's points are inside
  a part and which of its triangles go through it. `margin` is how far round the part it looks, 0 to 50 mm, 5 if you
  leave it out.
- `mcp__molda__torno_scan_deviation` with `{ "item": "box", "part": "plate", "scan": "s1", "faces": ["plate/F5"] }` says how
  far a part, or some of its faces, lie from the mesh. `from` is `part` (the default) or `scan`, `within` is 0.1 to
  200 mm (50 if left out) and `samples` is 100 to 20,000 (10,000 if left out).

`item` is the part item and `part` a name in it, as the other torno tools take them; leave `part` out for an item with
one part. The whole refs (`"part": "box/tub"`) still work. `torno_scans` takes no `item`: it lists every mesh.

Use these two. Don't write a script that reads the mesh.

Both are refused when the mesh isn't imported or placed, when the part isn't placed, and for a part torno moved for
display because the model put parts on top of each other. For that last one, give the model an `assembly(p)` that
places the parts (skill `torno-model`).

## Reading the answers

Every number from a mesh is given to 0.1 mm with `≈`. Pass it on that way, never as exact. Each answer ends by saying
what the mesh is. For a scan, the numbers are a measurement that is only as good as the scan. For a model, they say how
far your part is from a drawing, which may itself be off: say that to the person, and ask for a tape or caliper reading
where the fit matters. Don't add a dimension requirement to hold a part to a mesh: a dimension is of the model and never
ends on a mesh.

Read how the mesh is placed before you trust a reading. A rough fit is said first. After "moved since it was placed"
or "placed by hand", say so to the person. If it was "placed when the mesh was read otherwise" (a new unit, or a new
source file), ask them to place it again.
