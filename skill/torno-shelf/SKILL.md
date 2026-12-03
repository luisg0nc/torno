---
name: torno-shelf
description: Parts the person keeps across projects on MOLDA's shelf, such as a heat-set insert, a switch or a bearing, and how a torno model imports one. Use before modeling a bought part, when the person asks to keep or reuse a part, or when a model imports from shelf.
---

# torno parts on the shelf

The shelf is the person's own folder, outside any project. A torno entry (kind `Part`) is a bought part, or anything
else worth using again, written once.

## Before you model a bought part

Call `mcp__molda__shelf` with a `query` such as `heat-set insert`, or with none for the newest. It lists at most 50
entries, each with its version and the items that hold a copy. If one fits, call
`mcp__molda__shelf_use` with `entry` and `item`. It copies the entry into `<item>/shelf/<id>/`, and the model imports it:

```python
from shelf.m3_insert.part import Params as M3InsertParams, body
```

The alias is the id in CamelCase plus `Params`. Several entries have a `body`, so rename that too when a model imports
more than one: `from shelf.m3_insert.part import body as m3_insert_body`. An import of `cutout` or `keepout` works the
same way, where the part has them. Put the bought part in `references(p)` (see the torno-model skill).

Call `mcp__molda__shelf_use` into a part only for what goes into that part. Something that already exists, which the
part only has to fit round or keep clear of, is an item of its own (see "What is an item of its own" in the torno-model
skill).

A copy belongs to its item. `shelf_use` of a newer version replaces it whole, and is refused, with the reason, when the
copy has edits that were never put on the shelf. Put them first (see "Changing a part on the shelf"). Pass `replace: true`
only to lose edits the person wants gone.

## What an entry is

A folder with `part.py` and at most 8 other files: PDF datasheets, pictures and STEP files.

- `part.py`'s docstring: its first line is the part's name, and the rest says what it is.
- `Params`, a dataclass of its sizes, each with a source in its comment (see the torno-params skill).
- `body(p)`, the part as bought. It may also have `cutout(p)`, what it cuts out of a panel, and `keepout(p)`, the room
  to leave around it.

It's run as part of any model that imports it, so it imports nothing of the project it came from.

## The id

An id is small letters, digits and `_`, with a letter first, 2 to 48 characters in all. It's the folder `shelf/<id>`,
and a model imports it as the Python module `shelf.<id>.part`. So a hyphen or a capital won't do. Don't use a word
Python keeps for itself, such as `class` or `for`, either.

## Asking the person

Say in the chat what you are about to put or replace, then call the tool, and don't ask first: where the chat's mode
asks before edits, MOLDA's card asks the person and says what a yes does. A put over an entry that is there, and a use
with `replace: true`, are asked in every mode.

## Putting a part on the shelf

Write the folder in an item, for example `box/m3_insert/`, and build or measure it first. Then call
`mcp__molda__shelf_put` with `item`, `folder`, `id` and `name`. The answer names any problem torno found in the folder.
Fix it and put it again.

## Changing a part on the shelf

Edit the copy where it is, in `<item>/shelf/<id>/`, build or measure it, and put that same folder with the same `id`.
Its `.shelf.json` names the entry, so it becomes the next version and the folder is marked as that version. Other items'
copies stay behind until you call `shelf_use` for them. Don't make a second folder to stage the change, and don't
delete anything after: there is nothing to clean up.

To put a different folder over an entry, give `replaces` with the version the entry has, such as `2`. Without it, or
from a copy of an older version, MOLDA refuses and says why.
