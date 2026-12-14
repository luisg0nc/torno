# torno

torno makes parts. A part is a [build123d](https://github.com/gumyr/build123d) model in Python, and MOLDA builds it on
your computer each time its files are saved. You describe what you want in the chat and point at things on the part.
Claude writes the model.

torno is not a CAD program you draw in. It has no feature tree, and the way to change a solid is to change the model.

It adds two kinds of item. A part is a folder named by its id, with the model in `<id>.py`. A mesh is a real thing that
you can check a part against, either scanned with a phone or a 3D scanner or modelled by somebody.

## What it needs

- MOLDA 1.4 or later, on x86-64 Linux or an Apple silicon Mac. An Intel Mac cannot run it. On a Mac, MOLDA is a
  preview: "built and smoke-tested by CI; a chat with Claude was not tried on a Mac".
- uv, which runs torno's engine. The MOLDA package comes with it. If you run MOLDA from source, install it from
  [docs.astral.sh/uv](https://docs.astral.sh/uv/).
- About 900 MB for the engine's Python environment, which has build123d in it. The first setup needs the network.

You don't need to install Python or build123d yourself. uv takes care of both.

On x86-64 Linux you can run the engine in a container instead, with Docker or Podman and no uv. Its image is about 425
MB to download.

On a Mac with 8 GB of memory a part builds, but trying other values beside it may be refused until you close a project.
torno wants about 4 GiB free for that.

A model can also use bd_warehouse's library of screws, bearings, flanges, pipes, threads and sprockets. You can search it in the Shelf, under "Standard parts": each family shows a picture, and its parameters and the sizes there are in words. The agent searches it too, before it models a standard part by hand. Library parts carry no material in torno: a part is its shape and its colour, and the library's material labels reach no number or file.

## First setup

1. Open the Toolkits room. Until the environment exists, torno reads "Not set up yet".
2. Press "Make it now". MOLDA shows what the setup prints, and you can cancel it.
3. torno reads "Ready" once uv is found, the environment is made and the engine starts.

If the setup fails, the check says why. When you're offline, connect and press "Make it now" again. After an update of
MOLDA, a check may say the environment was made for an older version. The old one may still work. To update it, press
the button on that check.

### In a container

1. In the Toolkits room, under torno, choose "In a container". It's there when Docker or Podman is found.
2. Press "Get the image, about 425 MB". MOLDA shows what the download prints, and you can cancel it.
3. torno reads "Ready" once the image is here and the engine starts in it. The engine's check ends with "in the image".

The engine then runs as you, with no network, and sees only the open project, torno's own folders and what it is
handed. It is handed the font folders of your computer, so a model that names a font by its family gets the same font
as when it runs without a container. A mesh left outside the project is handed over too, with the files it names. A
font folder that is a symbolic link isn't handed over.

If the engine doesn't start in the image, the check says why. Nothing you install fixes that, since all of it came with
the image: choose "On this computer" instead. After an update of torno, the check may ask you to get its new image.

A new project starts with torno switched on if it is ready. You can switch it on or off for each project. A chat that
is already running keeps the toolkits it started with.

## A worked part: a box with a lid

You need a project with torno switched on.

1. Ask for the part in the chat, with the sizes you know:

   > Make a box with a lid, about 60 by 40 mm and 30 mm tall, with 2 mm walls and 0.2 mm of clearance per side
   > between the lid and the box. I'll print it in PETG.

2. Claude makes the item. In the "Ask before edits" mode, MOLDA shows you a card first. Say it is called `box`. You
   can also make an empty part yourself on the Map: press the "New item" card, pick "Part", type an id and press
   "Make item".
3. Claude may ask a question or two before the first model, about things that would change it. It also records how the
   part is made in `box/making.json`: the process, the material, which face goes on the print bed, the walls and the
   infill. Where you haven't said, it assumes a value and leaves you the question: the Map says it is waiting for you,
   and you answer it on the Brief page.
4. Claude writes `box/box.py`. Every size is a field of a class called `Params`, with a comment that says where the
   number came from. A shortened model looks like this:

   ```python
   from dataclasses import dataclass

   from build123d import Axis, Box, Location, Pos, Rot, fillet


   @dataclass(frozen=True)
   class Params:
       width: float = 60.0  # person: "about 60 by 40"
       depth: float = 40.0  # person: "about 60 by 40"
       height: float = 30.0  # person: "30 mm tall"
       wall: float = 2.0  # person: "2 mm walls"
       lid_height: float = 4.0  # assumed: plate 2 mm plus a 2 mm lip
       clearance: float = 0.2  # person: "0.2 per side"
       rounding: float = 1.0  # assumed: a soft edge


   def make_tub(p: Params):
       outer = Box(p.width, p.depth, p.height)
       inner = Pos(0, 0, p.wall) * Box(p.width - 2 * p.wall, p.depth - 2 * p.wall, p.height)
       return fillet((outer - inner).edges().filter_by(Axis.Z), p.rounding)


   def make_lid(p: Params):
       plate = Box(p.width, p.depth, p.wall)
       lip = Box(p.width - 2 * p.wall - 2 * p.clearance,
                 p.depth - 2 * p.wall - 2 * p.clearance,
                 p.lid_height - p.wall)
       lip = Pos(0, 0, -(p.lid_height - p.wall) / 2 - p.wall / 2) * fillet(lip.edges().filter_by(Axis.Z), p.rounding)
       return plate + lip


   def assembly(p: Params):
       """As put together: the lid on the tub."""
       lid = make_lid(p).moved(Location((0, 0, p.height / 2 + p.wall / 2)))
       return {"tub": make_tub(p), "lid": lid}


   def printables(p: Params):
       """As printed: each part flat on the bed."""
       return {"tub": make_tub(p), "lid": Rot(180, 0, 0) * make_lid(p)}
   ```

   `assembly` is the box as it goes together, and that is what MOLDA draws. `printables` lays each part out as it is
   printed.

5. Saving the file builds it. You see the tub and the lid in 3D, and Claude reads how the build went. After a failed
   build, the last good one stays on screen and is marked stale.
6. To point at something, click a part, face or edge and say what you want changed. What you have selected goes with
   your next message. You can also pin a note to a place.
7. Give sizes that must hold a requirement. For example, "the inside of the box must be 52 mm wide, within 0.5". It
   goes in the brief and is checked after every good build.
8. When it's right, open the Export page. torno exports STEP, STL and 3MF. torno gives each part a colour unless the
   model sets one, and STEP and 3MF files keep the colours. "Make usual" on a part's row makes 3MF when every piece is
   printed and STEP when every piece is machined. Bought pieces don't count. Where the pieces are made in different
   ways there's no "Make usual": press the row and choose the pieces in the export. "Save export" keeps an export, and
   MOLDA then writes its files to `exports/box/` under the same names each time.

A new part is not placed in the Assembly. Ask Claude to place it, or use "Place" there.

Your model may use `common/`, a folder at the top of the project for code that several parts share, as in
`from common.parts.ec11.part import body`. A change there builds every part again, and the history keeps it with each
build. "Go back" writes a part's own files only: it lists the files of `common/` that differ and leaves them as they are.

## Panels on a part

| Panel | What it does |
| --- | --- |
| Parameters | One line for each field of `Params`, with where its value comes from. An assumed value also has a dashed edge, and `=` marks a value the model works out. Try another value and torno builds the part with it. A row opens while you use its field or while its value is tried, showing the whole comment and, for a field with a minimum and a maximum, a slider. The model file stays as it is. "Reset" puts one field back and "Reset all" every one. To keep a value, press "Bake in" beside it: that puts a sentence in the chat's box, for you to read and send, asking Claude to change the default. A field's name is a button too: it puts `Params.<name>` in the box so you can write the rest. Rest the pointer on a row to tint the faces that value would move. To find a field, click in the panel, press `/` and type part of its name or comment. The counts above the list show all fields, or only the numbers that are assumed, come from the brief or name no source. |
| Checks | The model's own checks (clearance, overlap, thin walls, overhangs and others), failing ones first. Under them are the sizes shown on the part. |

## Tools on a part

These are in the bar beside the 3D view, on the part's own page and in the Assembly when only that part is selected.
Each opens a small card with its settings while it is in use. Its key works while the view has the focus, and Escape
lets go of Measure or Section.

| Tool | Key | What it does |
| --- | --- | --- |
| Measure | M | Click two faces for a distance or an angle, or one for a radius, a diameter or a wall thickness. Then show the size on the part, or keep it as a requirement. |
| Section | S | Cuts the part with a plane along an axis. Pick the axis and type the offset in the card, or drag the handle. "Flip" takes away the other side. The cut stays when you let go of the tool, until you press "Off" in the card. |
| Section handle | H | Shows or hides the handle that drags the cut. It starts on. |
| Explode | E | Draws the parts apart and puts them back. The card sets how far, from the centre or along which axis. A group of parts (see "Groups of parts") moves as one piece. |
| Layout | Y | Chooses which layout of the model the view draws: the Assembly, or As printed where the model has a print layout. A part with one layout has no Layout tool. |

Section and Explode change only the picture.

### Groups of parts

A model can gather parts into groups with `groups(p)`, such as the pieces that make up a drive or an enclosure. The Parts
list shows a group as a folder with its parts inside. Hiding the group hides all of them, Explode moves the group as one
piece, and a click on the part still selects that part. Putting a part in a group changes none of its refs, so the pins
and checks on it stay where they were. A group's own ref looks like `box/drive/*`. Claude can use it where it would use
a part, to list a group's faces or to check the group against another part, with one reading for each part.

### Tags

torno numbers a part's faces and edges again in each build, so `box/lid/F12` can be another face after an edit. A model
can name the ones that matter with `tags(p, parts)`, which gives each a name such as `top` or `bore`. The ref
`box/lid/@top` then names that face in every build, and torno finds its number for you. Pins, checks, sizes and a limite
study's loads and fixed faces can all use it, and none of them loses its face when the model changes. Claude tags a face
before it names the face in a study or a check.

The 3D view lights a tag by its faces, and a click on a tagged face selects the tag. It does not draw a tag's edges, nor a
face on a model so large that the view's map has no room for it. Claude is told what of a tag is not drawn; the tag is
still good, and a pin on it may be refused.

If the model names a face it does not have, such as one taken from another part or from before the part changed, the build
fails and says which tag. A tag that names several faces can be selected and described, but a measurement needs one.

As printed shows the pieces of `printables` on the print bed, each with the face down that `making.json` names. You
see the bed's outline if torno knows its size, from `making.json` or the model's `Params`. You can only look at this
layout: you can't select or measure anything in it. Section cuts it, without drawing the cut faces, and Explode stays
off. A part without a print layout has no As printed in the Layout tool; ask Claude to write one.

### Reading another item

A part can use the shape of another item of the project, such as a part you made or a part that already exists, with
`read_item("lid")` in its model. torno builds that item first and builds this part again each time that item builds.
Write the id as a string in the call. An id made in code, such as a variable, isn't seen, and the build fails and says so.
What you read of another item is its shape as built, not where it stands in the Assembly.

torno sometimes has to build a part again to measure or export it, as after a restart. It then reads the same builds of
the other items as that build read, even if they have been built since. If one of those is no longer kept, torno names it
and says to build the part again.

A part can't read a mesh, which has no solids to hand over, and a link check has nothing to read in one either. To fit a
part to a mesh, use the clash and deviation tools (`torno_scan_clash` and `torno_scan_deviation`). To check that a part clears
something that exists and is not made, add it as a reference item, place it in the Assembly, and use the link checks
(clearance or fits-inside) instead of copying its geometry into the model.

## Meshes

To bring in a mesh, press the "New item" card on the Map, choose Mesh, give it an id and press "Make item". MOLDA asks
for the file, then asks you to say yes.

A new mesh counts as a scan of the real thing. If someone drew it, change "What it is" to a model on the mesh's own
panel. Only a scan is a measurement. A model you downloaded may itself be wrong, and torno says so wherever it compares a
part with one.

torno reads `.glb`, `.gltf`, `.obj`, `.ply` and `.stl` files, up to 2 GiB and 20,000,000 triangles, and draws at most
2,000,000. A point cloud has no triangles and is refused.

Importing copies your file into the mesh's folder in the project, along with the files it needs next to it, such as
materials and textures. Before anything is made, MOLDA shows you the file's name and size, and warns you if it is over
64 MB. New item copies the file you chose into the project, whatever its size. If you ask Claude to import a file of more
than 64 MB, it asks whether to copy it in or leave it where it is. A file left
outside the project is one the project depends on, and the mesh's panel says so. Your original file isn't changed.

On the mesh's own panel you can correct the unit and the up axis. torno guesses them when you import the file and
says which were assumed. To place the mesh, use "Floor" (three clicks on its floor, which becomes level at z 0) or
"Pairs" (3 to 8 points on the mesh, each with the same spot on a part). Fitting never scales it.

A scan is good to a few millimetres at best and shows only what the camera saw. Numbers from a mesh are shown to 0.1 mm
with `≈`. Don't treat them as exact.

## What it takes to make a part

MOLDA can ask an item what it needs to be made, so that a toolkit that gathers the needs of a whole project, such as
a build booklet, can list them. torno answers from a good build of the part:

- One line to make each part the build draws, with how it is made as `making.json` says: the process, the material,
  and for a print its walls, infill and layers. A build doesn't record that two parts are the same shape, so legs
  named `leg_1` to `leg_4` are four lines.
- One line of filament to buy for each material that is printed, in grams. The number is not a slicer's estimate: it
  is the parts weighed as solids, so infill uses less, while supports, a brim and purged filament are extra. torno
  knows the density of PLA, PETG, ABS, ASA, TPU, PC and nylon (written `nylon`, `PA`, `PA6` or `PA12`), each at the
  high end of common filaments.

A part in another material, such as `PLA-CF`, gets no line to buy, and neither does one that is machined, cut from
sheet or cast. Bought parts that `references(p)` puts in the assembly aren't listed either: a build keeps the name the
model gave each one, not which screw or bearing it is. If a printed part has no volume, its material gets no filament
line at all.

## What Claude gets

Besides MOLDA's own tools, such as looking at a view and waiting for a build, torno gives Claude these:

| Tool | What it does |
| --- | --- |
| `torno_measure` | Measures the last good build with the exact geometry: distance, angle, radius, diameter, thickness, box, volume, area, mass. |
| `torno_faces` | Lists a build's faces with the way each one goes, its area and its centre, filtered by direction or size. |
| `torno_check` | Checks two parts for overlap or clearance, all pairs for interference, and a part's mesh, thin walls, overhangs or fit on a print bed. It also reads the model's own checks with what was measured. |
| `torno_try_fillet` | Says what a fillet or chamfer on chosen edges would do, and keeps nothing. |
| `torno_try_params` | Builds the model with other values and says what changed. Changes nothing. |
| `torno_dimension_show` | Draws a size on the part. |
| `torno_view`, `torno_section` | Cuts the part open or draws it apart, as a picture or in your view, and gives the outline and area of a cut. |
| `torno_scans`, `torno_scan_clash`, `torno_scan_deviation` | Lists the meshes, and compares a part with one. |

When a build fails in a fillet, a chamfer or a boolean, a second line starting with `Why:` says which edges or
operands are at fault. The [build123d documentation](https://build123d.readthedocs.io/) explains the operations.

## The shelf

A part you want again in other projects, such as a bearing or a heat-set insert, can go on MOLDA's shelf. It is a
folder with a `part.py` (its sizes and a `body` function), and up to 8 more files such as a datasheet or a STEP file.
Claude says what it is going to put there. In "Ask before edits", MOLDA then asks you on a card. It also asks when
edits are allowed, before a part that is already on the shelf is changed or a copy's own changes are thrown away. A model
imports a copy from `shelf/<id>/`. To change a part on the shelf, Claude edits the copy in place and puts that folder
again, which makes the next version. Using a newer version replaces a copy whole, and MOLDA refuses if the copy has
changes that were never put on the shelf.

## What torno doesn't promise

A check that passes is what was measured. It is not proof that a part will print or fit. The fit gaps and wall sizes
Claude starts from are typical values and may be wrong for your printer, so a part that measures right in the model can
still need another try on the printer. To check whether a part is strong enough, switch on limite.
