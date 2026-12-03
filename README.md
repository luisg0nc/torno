# torno

torno is a toolkit for [MOLDA](https://molda.luisg.me), a Linux desktop workbench where an AI coding agent builds
things. With torno, the agent writes parts to make in Python with [build123d](https://github.com/gumyr/build123d), and
torno builds them on your computer. A part has panels for its parameters and checks. With the tools on its 3D view you
can measure it, cut it and draw its parts apart. It exports to STEP, STL and 3MF. torno can also import a 3D scan, so
that a part can be designed around it.

## What it needs

torno's engine runs in a Python environment of its own, which [uv](https://docs.astral.sh/uv/) makes. The MOLDA
package comes with uv. If you run MOLDA from source, install uv yourself. The first time, press "Make it now" in
MOLDA's Toolkits room. That downloads about 900 MB, so you need to be online.

## Add it to MOLDA

The MOLDA package comes with torno. To add another version, open the Toolkits room with no project open and press
"Add a toolkit". Then give it a release's `torno-<version>.tgz`, either as a file or as its `https` address. When MOLDA
has two versions of torno, it runs the newer one that it can load.

A toolkit is trusted code. It runs with your rights and MOLDA doesn't sandbox it.

## Work on it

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
