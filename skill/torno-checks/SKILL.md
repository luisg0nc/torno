---
name: torno-checks
description: How a torno model declares its own checks in `checks(p)`, how to check clashes, clearances and printability with torno_check, and how to find why a fillet, chamfer or boolean failed (a build's diagnosis, torno_try_fillet). Use when writing or changing a model, when a build warns about a model check, before saying a part fits or prints, and when a fillet, chamfer or boolean fails.
---

# Checks and diagnosis

## The model's own checks

A model may define `checks(p)`, beside `assembly(p)`. It returns a list of declarations, and the engine measures each
one at every build. Declare what the design depends on, such as the gap a lid needs, so that a later edit that breaks it
is told at once.

```python
def checks(p):
    return [
        {"name": "lid clears the tub", "kind": "clearance", "a": "lid", "b": "tub", "min": 0.15, "max": 0.25},
        {"name": "lid and tub share nothing", "kind": "overlap", "a": "lid", "b": "tub"},
        {"name": "walls", "kind": "thin", "a": "tub", "min": p.wall},
        {"name": "one piece", "kind": "solids", "a": "lid", "equals": 1},
    ]
```

Each has a `name` of its own, a `kind`, and maybe a `layout`. `a` and `b` name a part or a group of `groups(p)`.

| Kind | Takes | What is wanted |
|---|---|---|
| `clearance` | `a`, `b` and bounds | the least distance between the two, mm |
| `overlap` | `a`, `b`, bounds if you like | the volume they share, mm³. With none, nothing |
| `solids` | `a` and bounds | how many solids the part has |
| `volume` | `a` and bounds | mm³ |
| `thin` | `a`, `min` | no wall under `min` mm, found by sampling |
| `overhang` | `a`, `angle` if you like (45) | no face beyond the angle from vertical |
| `mesh` | `a` | the mesh to print is closed |
| `bed` | `size` `[x, y, z]` | the layout fits that bed |
| `interference` | nothing | no pair of parts shares volume |

Bounds are `min`, `max` or both, `equals`, or `expected` with `tolerance` or `percent`. `thin`, `overhang`, `mesh` and
`bed` are measured in the `print` layout where the model has one.

A check that does not pass is a warning on the build, named after the check, and the prompt says which kinds fail. It
does not fail the build. The checks that pass are counted in one note, which names them while they fit. To read every
check with what was measured, passing ones too, call `torno_check` with `kind: "model"`. A check that is written wrong
does fail the build, and the error says how. Checks share 10 seconds, and those left are told as not run. The person
sees them in the Checks panel, failing ones first.

When a check fails, fix the model. Don't loosen a bound, rename a check or remove it to make the warning go. If the
bound itself is wrong, say so to the person and why, and change it once they agree.

## Checking without editing the model

`torno_check` asks the engine about the last good build:

- `overlap` and `clearance` take two parts, `a` and `b`.
- `interference` takes no part. It tries every pair.
- `mesh`, `overhang` and `thin` take one part, `a`.
- `bed` takes no part and needs `size`. MOLDA keeps no printer profiles, so ask the person for the bed's size when you
  don't know it.
- `model` takes no part. It answers the model's own checks as that build measured them, and asks the engine nothing.

What you leave out of a print check comes from `making.json` (see `torno-making`). `thin` uses the part's `walls_mm`, or
0.8 mm if it names none. `overhang` uses 45°. The answer says which default it took.

An overhang is measured the way up the layout lies. If `making.json` puts another face on the bed than `-z`, give the
model a `printables(p)` that lays the parts out as they are printed.

Face numbers in an answer from the `print` layout are written `tub/F3 of the print layout`. They are not refs of the
build on screen, so don't pass them to `select`, `show` or `torno_measure`.

`≈` and "approximate" mean the value is not exact. `thin` samples points of each face, so "no wall under 1.2 mm where
sampled" does not prove there is none. No check says that a part will print.

## A fillet, a chamfer or a boolean that fails

A build that fails in one gives a second problem that starts with `Why:`. For a fillet or a chamfer it says which edges
fail alone, or which pairs, and the largest size that works. For a boolean it says what is wrong with its operands, such
as a tool that ends flush with the face it cuts. Edges and faces there are numbered by their place in the call or the
operand. They are not refs, because the failed build drew nothing.

Before you change a failing fillet or chamfer again, try it with `torno_try_fillet`. It takes `item`, `part`, `edges`
(refs such as `box/lid/E3`), `radius` and, for a chamfer, `kind`. It runs on the last good build and keeps nothing. So
first get a good build, by taking the fillet out if you have to, then pick the edges on it. Edge numbers can change when
you edit the model.

Don't lower the radius by guesswork, and don't wrap the call in `try`: a fillet that is skipped without a word is a
part that is not the one you described. The `build123d` skill has more on why these operations fail.
