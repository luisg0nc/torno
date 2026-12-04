<p align="center">
  <img src="icons/torno.svg" alt="The torno logo: a bench vise holding a part" width="96" height="96">
</p>

<h1 align="center">torno</h1>

<p align="center">
  Parts to make, written in Python by an AI coding agent.<br>
  You point at the part. The agent writes the model. MOLDA builds it every time it's saved.
</p>

<p align="center">
  <a href="https://github.com/luisg0nc/torno/actions/workflows/ci.yml"><img src="https://github.com/luisg0nc/torno/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue" alt="Apache-2.0 licence"></a>
</p>

<p align="center">
  A toolkit for <a href="https://github.com/luisg0nc/molda">MOLDA</a> ·
  <a href="https://molda.luisg.me/torno/">torno in the MOLDA manual</a>
</p>

<p align="center">
  <a href="#why-torno">Why</a> ·
  <a href="#features">Features</a> ·
  <a href="#getting-started">Getting started</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#contributing">Contributing</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/luisg0nc/torno/main/docs/images/hero-dark.png">
    <img src="https://raw.githubusercontent.com/luisg0nc/torno/main/docs/images/hero.png" alt="A MOLDA demo project in 3D, drawn apart: a lid with six holes, a circuit board shown see-through, a box with an opening for a USB socket and a clamp arm" width="700">
  </picture>
</p>

> [!NOTE]
> torno is new as a toolkit for MOLDA, which runs on x86-64 Linux and on Apple silicon Macs. On a Mac, MOLDA is a
> preview: "built and smoke-tested by CI; a chat with Claude was not tried on a Mac". Expect rough edges, and please
> [open an issue](https://github.com/luisg0nc/torno/issues) when you find one.

## Why torno

torno is a toolkit for [MOLDA](https://molda.luisg.me), a desktop workbench where an AI coding agent builds
things. With torno, the agent writes parts to make in Python with [build123d](https://github.com/gumyr/build123d), and
torno builds them on your computer. You describe what you want in the chat and point at things on the part.

torno is not a CAD program you draw in. It has no feature tree, and the way to change a solid is to change the model.

## Features

- **Built on every save.** You see the part in 3D. After a failed build, the last good one stays on screen, marked
  stale.
- **Point, don't describe.** Click a part, face or edge, or pin a note to a place, and it goes to the agent with your
  next message.
- **Parameters and checks.** A part has panels for both. You can try another value, and see where each value comes
  from. The model's own checks cover things like clearance, overlap, thin walls and overhangs.
- **Measure, cut, draw apart.** The tools on the 3D view measure distances, angles, radii and wall thickness, cut the
  part with a plane and pull its parts apart. A size you keep as a requirement is checked after every good build.
- **Exact tools for the agent.** It can measure the last good build with the exact geometry, check parts for overlap or
  clearance, and see what a fillet would do before it makes one.
- **Export.** STEP, STL and 3MF.
- **Design around a scan.** torno imports a mesh, such as a 3D scan, in `.glb`, `.gltf`, `.obj`, `.ply` or `.stl`, so
  that a part can be designed around it. Numbers from a mesh are approximate.
- **Standard parts.** The Shelf has bd_warehouse's screws, bearings, flanges, pipes, threads and sprockets, and keeps
  parts of your own to use again.

A check that passes is what was measured. It is not proof that a part will print or fit. To check whether a part is
strong enough, there is [limite](https://github.com/luisg0nc/limite).

## Getting started

### Requirements

- MOLDA, on x86-64 Linux or an Apple silicon Mac, with [Claude Code](https://code.claude.com/docs) installed and
  signed in. An Intel Mac cannot run it.
- [uv](https://docs.astral.sh/uv/), which makes the Python environment for torno's engine. The MOLDA package comes
  with uv. If you run MOLDA from source, install uv yourself.
- About 900 MB for that environment, downloaded once, so you need to be online.
- On a Mac with 8 GB of memory a part builds, but trying other values beside it may be refused until you close a
  project. torno wants about 4 GiB free for that.

### Install

The [MOLDA package](https://github.com/luisg0nc/molda/releases/latest) comes with torno. To add another version, open
the Toolkits room with no project open and press "Add a toolkit". Then give it a
[release's](https://github.com/luisg0nc/torno/releases) `torno-<version>.tgz`, either as a file or as its `https`
address. When MOLDA has two versions of torno, it runs the newer one that it can load.

A toolkit is trusted code. It runs with your rights and MOLDA doesn't sandbox it.

### First setup

Open the Toolkits room and press "Make it now" under torno. It reads "Ready" once uv is found, the environment is made
and the engine starts. Then, in a project with torno switched on, ask for a part in the chat with the sizes you know:

> Make a box with a lid, about 60 by 40 mm and 30 mm tall, with 2 mm walls and 0.2 mm of clearance per side between
> the lid and the box. I'll print it in PETG.

The [manual](https://molda.luisg.me/torno/) follows this part from the first message to the export.

## How it works

A part is a folder of a MOLDA project, named by its id, with the model in `<id>.py`. The agent, Claude Code, writes the
model, with its sizes as fields of a class called `Params`:

```python
from dataclasses import dataclass
from build123d import Box, Cylinder, Pos

@dataclass(frozen=True)
class Params:
    side: float = 40
    wall: float = 2

def assembly(p):
    inner, height = p.side - 2 * p.wall, p.side - p.wall
    tub = Pos(0, 0, height / 2) * Box(p.side, p.side, height)
    tub -= Pos(0, 0, p.wall + inner / 2) * Box(inner, inner, inner)
    tub += Pos(0, 0, p.wall + 10) * Cylinder(3, 20)
    lid = Pos(0, 0, height + p.wall / 2) * Box(p.side, p.side, p.wall)
    return {"tub": tub, "lid": lid}
```

MOLDA builds the part each time its files are saved. torno's engine, a Python package in `engine/`, runs the model in
an environment of its own, and the app draws the result. The agent gets tools from torno to measure, check, section
and look at what it made.

## Contributing

Issues and pull requests are welcome. For anything bigger than a small fix, open an issue first.
[CONTRIBUTING.md](https://github.com/luisg0nc/torno/blob/main/CONTRIBUTING.md) says how to send a change. Report a
security problem in private, as [SECURITY.md](https://github.com/luisg0nc/torno/blob/main/SECURITY.md) says.

### Work on it

You need Node 22.12 or later and pnpm.

```sh
pnpm install
pnpm typecheck
pnpm test          # the unit tests, against a stand-in engine
pnpm run pack      # builds dist/ and writes torno-<version>.tgz
```

`pnpm install` takes `@molda/sdk` from the `sdk-v1.0.0` release of [MOLDA](https://github.com/luisg0nc/molda), at the
address `package.json` names. The `@molda` name on npm belongs to someone else, so never install `@molda/sdk` from
the npm registry.

Keep the `run` in `pnpm run pack`. `pnpm pack` is pnpm's own command and makes an npm package.

The engine is in `engine/` and has tests of its own. The first sync downloads about 900 MB.

```sh
cd engine
uv sync --frozen
uv run --no-sync pytest
```

No unit test runs the real engine. After a change to the engine, or to how the toolkit talks to it, run the check
that does, from the repository's root:

```sh
export UV_PROJECT_ENVIRONMENT="$PWD/engine/.venv"
uv sync --frozen --no-install-project --project engine
node test/real-build.mjs
```

To try a change in MOLDA, pack it and add the archive as a file. Give it a higher version in `toolkit.json` than the
one MOLDA has, or MOLDA won't switch to it. [Writing a toolkit](https://github.com/luisg0nc/molda/blob/main/docs/toolkits.md)
is the guide to the contract between a toolkit and MOLDA.

## Licence

Apache-2.0. See [LICENSE](LICENSE).
