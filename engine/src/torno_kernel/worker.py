"""The forked build process: load, tessellate, reply once, then answer queries.

Everything here runs in a child of the supervisor and leaves through
``os._exit``, so the supervisor's own cleanup never runs twice.
"""

import ctypes
import json
import os
import resource
import select
import signal
import socket
import sys
import threading
import time
import traceback
from collections.abc import Callable
from pathlib import Path
from typing import Any, NoReturn

from . import glb, loader, queries, tess
from .frames import read_frame, write_frame

_PR_SET_PDEATHSIG = 1
_PR_SET_DUMPABLE = 4


def run(
    sock: socket.socket,
    capture_fd: int,
    dir: str,
    model: str,
    parent: int | None = None,
    deadline: float | None = None,
    overrides: dict[str, Any] | None = None,
    trial: list[dict[str, Any]] | None = None,
    reads: dict[str, str] | None = None,
) -> NoReturn:
    """Build ``dir/model`` and serve queries on ``sock``. Never returns.

    The caller has already closed the supervisor's other descriptors.
    ``capture_fd`` receives everything the model writes to stdout and stderr.
    ``parent`` is the supervisor's pid, read before the fork. ``deadline``
    (``time.monotonic``) is when the build's timeout runs out.
    ``overrides`` are values for fields of the model's ``Params`` (``loader.apply_overrides``).
    ``trial``, a list of queries (``name`` and ``args``), makes this a trial: the model is built, the queries are
    answered in this process, one frame says it all and the worker leaves; it never serves.
    """
    try:
        _isolate(capture_fd, os.getppid() if parent is None else parent)
        channel = sock.makefile("rwb")
        built = _build(channel, dir, model, deadline, overrides, trial, reads)
        if built is not None:
            _serve(channel, *built)
    except BaseException:
        # Nothing may propagate into the supervisor's stack, which this
        # process inherited. A broken socket means the supervisor is gone.
        pass
    finally:
        os._exit(0)


def _isolate(capture_fd: int, parent: int) -> None:
    if sys.platform.startswith("linux"):
        libc = ctypes.CDLL(None)
        # No core dump: with systemd-coredump a crashed worker takes seconds to reap.
        libc.prctl(_PR_SET_DUMPABLE, 0)
        # Die with the supervisor even if it is killed before it can clean up.
        libc.prctl(_PR_SET_PDEATHSIG, int(signal.SIGKILL))
    else:
        # macOS has no prctl: no core file by the limit, and a thread that sees the supervisor go.
        resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
        threading.Thread(target=_watch_parent, args=(parent,), daemon=True, name="parent-watch").start()
    devnull = os.open(os.devnull, os.O_RDONLY)
    os.dup2(devnull, 0)  # a model that reads stdin must not eat protocol frames
    os.close(devnull)
    os.dup2(capture_fd, 1)
    os.dup2(capture_fd, 2)
    # Line buffered, so the output survives a crash or a kill.
    sys.stdout.reconfigure(line_buffering=True)
    sys.stderr.reconfigure(line_buffering=True)


def _watch_parent(parent: int, leave: Callable[[int], Any] = os._exit) -> None:
    """Leave, with the whole process, once the process ``parent`` is gone. Runs in a thread of its own.

    Where there is kqueue it waits for the process to exit; where there is none (or it cannot be
    asked) it looks every half second whether this process has been given to another parent.
    The thread does nothing else and holds no lock the model's code could want.
    """
    try:
        kqueue = select.kqueue()
        event = select.kevent(
            parent,
            filter=select.KQ_FILTER_PROC,
            flags=select.KQ_EV_ADD | select.KQ_EV_ONESHOT,
            fflags=select.KQ_NOTE_EXIT,
        )
        try:
            kqueue.control([event], 0, 0)  # registers; an error is raised here, not told as an event
        except ProcessLookupError:
            leave(0)  # the supervisor is already gone
            return
        kqueue.control(None, 1, None)
        leave(0)
        return
    except (AttributeError, OSError):
        pass  # no kqueue, or it will not watch this process
    while os.getppid() == parent:
        time.sleep(0.5)
    leave(0)


def _build(
    channel: Any,
    dir: str,
    model: str,
    deadline: float | None = None,
    overrides: dict[str, Any] | None = None,
    trial: list[dict[str, Any]] | None = None,
    reads: dict[str, str] | None = None,
) -> tuple[dict[str, Any], dict[Any, Any]] | None:
    """Send the build's one result frame.

    Returns the shapes and what the build worked out of each part that its
    queries would otherwise work out again, or None on failure and after a
    trial. A failure inside a fillet, a chamfer or a boolean of build123d
    carries why it failed (``diagnose``), found here, before the frame is
    written, within what the build's ``deadline`` leaves.
    """
    try:
        report: dict[str, Any] = {}
        layouts, params, groups, declared = loader.load_model(Path(dir), model, overrides, report, reads)
        kept: dict[Any, Any] = {}
        scene, blob, shapes = tess.build_scene(layouts, model, kept)
        # Read here, by the worker that loaded the model: the supervisor never does.
        scene["params"] = params
        # Which overrides the build took, and which it dropped (with why): told, never silently lost.
        scene["applied"], scene["dropped"] = report.get("applied", {}), report.get("dropped", [])
        scene["checks"] = _model_checks(declared, layouts, shapes, groups, kept)
        if trial is not None:
            # Nothing of a trial is drawn or kept: what each of its faces is, and what it was asked, is all it is for.
            prints = _face_prints(scene, shapes, kept)
            answers = _answers(trial, shapes, kept)
            _flush_output()
            write_frame(channel, {"ok": True, "scene": scene, "face_prints": prints, "answers": answers})
            return None
        blob = _drawn(scene, blob, _members(layouts, groups))
        _flush_output()
        # Inside the try: a scene that cannot be written as JSON (a NaN volume)
        # is refused before a byte of it is sent, and is a failure like any other.
        write_frame(channel, {"ok": True, "scene": scene}, blob)
        return shapes, kept
    except loader.LoadError as e:
        error = {"kind": e.kind, "message": e.message, "traceback": e.traceback}
        failed: BaseException = e
    except SystemExit as e:
        error = _exception(f"{model} exited instead of defining a scene: sys.exit({e.code!r})")
        failed = e
    except BaseException as e:
        error = _exception(str(e) or type(e).__name__)
        failed = e
    _flush_output()
    diagnosis = _diagnose(failed, error, deadline)
    if diagnosis is not None:
        error["diagnosis"] = diagnosis
    write_frame(channel, {"ok": False, "error": error})
    return None


def _face_prints(scene: dict[str, Any], shapes: dict[str, Any], kept: dict[Any, Any]) -> dict[str, Any]:
    """What each face of the layout a build is drawn from is (``faceprints``): of no part, with nothing in it."""
    if not scene["layouts"]:
        return {"parts": {}}
    return queries.run(shapes, "face_prints", {"layout": scene["layouts"][0]}, kept)


def _answers(asked: list[dict[str, Any]], shapes: dict[str, Any], kept: dict[Any, Any]) -> list[dict[str, Any]]:
    """The reply to each query of a trial, in order: ``{"ok": true, "result": …}`` or ``{"ok": false, "error": …}``.
    A query that fails, or whose answer cannot be written, fails alone."""
    answers: list[dict[str, Any]] = []
    for request in asked:
        try:
            result = queries.run(shapes, request.get("name"), request.get("args"), kept)
            if isinstance(result, queries.WithBlob):
                result = result.result
            reply: dict[str, Any] = {"ok": True, "result": result}
            json.dumps(reply, allow_nan=False)
        except queries.QueryError as e:
            reply = {"ok": False, "error": {"kind": e.kind, "message": e.message}}
        except Exception as e:
            reply = {"ok": False, "error": _exception(str(e) or type(e).__name__)}
        answers.append(reply)
    return answers


def _members(layouts: dict[str, dict[str, Any]], groups: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """The model's groups with their parts by node name, as ``tess.build_scene`` names the parts."""
    names = glb.node_names(name for named in layouts.values() for name in named)
    return [{**group, "parts": [names.get(part, part) for part in group["parts"]]} for group in groups]


def _model_checks(
    declared: list[dict[str, Any]],
    layouts: dict[str, dict[str, Any]],
    shapes: dict[str, Any],
    groups: list[dict[str, Any]],
    kept: dict[Any, Any],
) -> list[dict[str, Any]]:
    """The model's own checks, measured (``modelchecks.run``): none of them fails the build.

    Each is ``name``, ``kind``, ``args`` (what the declaration says besides those two, its parts by their node
    names, as refs name them), ``value`` (null when none was measured), ``unit``, ``bounds`` (``min``, ``max``:
    null for no bound), ``pass``, and ``status``: ``pass``, ``fail``, ``error`` (it could not be measured) or
    ``not run``, the last two with a ``reason``. Once measured, ``layout``, ``exact`` and ``how`` too.
    """
    if not declared:
        return []
    from . import modelchecks

    # As ``tess.build_scene`` names the parts, which the shapes are kept by.
    names = glb.node_names(name for named in layouts.values() for name in named)
    asked = [{key: names.get(value, value) if key in ("a", "b") else value for key, value in one.items()} for one in declared]
    members = _members(layouts, groups)
    told = []
    for result in modelchecks.run(asked, shapes, members, kept):
        said = {
            "name": result["name"],
            "kind": result["kind"],
            "args": {key: value for key, value in result["declared"].items() if key not in ("name", "kind")},
            "value": result.get("value"),
            "unit": result["unit"],
            "bounds": {"min": result["min"], "max": result["max"]},
            "pass": result["status"] == "pass",
            "status": result["status"],
        }
        said.update({key: result[key] for key in ("layout", "exact", "how", "reason") if key in result})
        told.append(said)
    return told


def _diagnose(error: BaseException, told: dict[str, Any], deadline: float | None) -> dict[str, Any] | None:
    """Why a fillet, a chamfer or a boolean of build123d failed, if one raised ``error``; None otherwise.

    It runs in this worker, which is about to exit: no fork, no other process. What OCC
    might print meanwhile is not the model's output, and is not captured with it. It runs
    fillets the model never ran, and one of them may crash the worker or run past the
    build's timeout: so the error as it stands (``told``) is written to the captured output
    first, where a crash or a timeout still reports it, and taken out again once the
    diagnosis is over.
    """
    from . import diagnose

    # Whatever goes wrong here, the build's own error is still written: a diagnosis that fails is none.
    try:
        if diagnose.find(error) is None:
            return None
        noted = _note(told)
        saved = [os.dup(1), os.dup(2)]
        devnull = os.open(os.devnull, os.O_WRONLY)
    except Exception:
        return None
    try:
        os.dup2(devnull, 1)
        os.dup2(devnull, 2)
        return diagnose.from_exception(error, diagnose.budget_left(deadline))
    except Exception:
        return None
    finally:
        _flush_output()
        os.dup2(saved[0], 1)
        os.dup2(saved[1], 2)
        for fd in (*saved, devnull):
            os.close(fd)
        if noted is not None:
            _unnote(noted)


def _note(told: dict[str, Any]) -> int | None:
    """Write the build's error at the end of the captured output, saying a diagnosis follows; where it began,
    or None when the capture cannot be cut back to that (it is then not written)."""
    try:
        at = os.lseek(1, 0, os.SEEK_END)
    except OSError:
        return None
    last = [line for line in str(told.get("traceback") or "").splitlines() if line.strip()][-1:]
    text = (
        f"[torno] The build failed: {told.get('message', '')}\n"
        + "".join(f"[torno] {line.strip()}\n" for line in last)
        + "[torno] It was being tried again in parts to say why; if the build ends here, that stopped it.\n"
    )
    try:
        os.write(1, text.encode("utf-8", "replace"))
    except OSError:
        return None
    return at


def _unnote(at: int) -> None:
    """Cut the captured output back to where the note began: the diagnosis ended, and the error says it all."""
    try:
        os.ftruncate(1, at)
        os.lseek(1, at, os.SEEK_SET)
    except OSError:
        pass


def _drawn(scene: dict[str, Any], blob: bytes, members: list[dict[str, Any]] | None = None) -> bytes:
    """Add to a built scene what the app draws of it (``glb``): the ``.glb`` at the end of the blob (``glb``, where
    it lies), its ref map (``refMap``), the layout both are of (``layout``) and the model's groups that are drawn
    (``groups``: ``name``, ``node``, ``ref``, ``parts``; ``glb.drawn_groups``). A scene with no layout, of a model
    with nothing in it yet, has none of the four."""
    if not scene["layouts"]:
        return blob
    data, refs, layout = glb.of_scene(scene, blob, members or [])
    scene.update(glb={"offset": len(blob), "length": len(data)}, refMap=refs, layout=layout, groups=glb.drawn_groups(scene, members or []))
    drawn, placed, problems = [blob + data], len(blob) + len(data), {}
    # The layouts after the first, to look at: the print layout is laid on the bed by ``laid_out``, once the build is held.
    for other in (name for name in scene["layouts"][1:] if name != tess.ARRANGED_LAYOUT):
        try:
            own = glb.of_layout(scene, blob, other)
        except Exception as e:  # noqa: BLE001 a layout that cannot be drawn fails no build
            problems[other] = str(e) or type(e).__name__
            continue
        scene.setdefault("layoutGlbs", {})[other] = {"offset": placed, "length": len(own)}
        drawn.append(own)
        placed += len(own)
    if len(scene["layouts"]) > 1:
        scene["layoutProblems"] = problems
    return b"".join(drawn)


def _serve(channel: Any, shapes: dict[str, Any], kept: dict[Any, Any] | None = None) -> None:
    """Answer query frames until the supervisor closes the socket.

    ``kept`` is what the build worked out of the parts, to begin with.
    """
    # What a query works out of a part (its faces taken apart and boxed, its
    # area, its box) is the same for every later one: these shapes are the
    # worker's for its life.
    kept = {} if kept is None else kept
    while True:
        try:
            frame = read_frame(channel)
        except (ValueError, RecursionError) as e:
            # The frame was whole and its header was not JSON Python reads (an
            # integer of thousands of digits, brackets nested by the hundred
            # thousand): the next frame starts where it should. Whose request it
            # was cannot be said: the supervisor takes it for the oldest it waits on.
            _refuse_unread(channel, f"a request could not be read: {e}")
            continue
        if frame is None:
            break
        request, _ = frame
        if not isinstance(request, dict):
            _refuse_unread(channel, "a request must be a JSON object")
            continue
        # A file made of the build (``export``) goes as the reply's blob, beside its result.
        blob = b""
        try:
            result = queries.run(shapes, request.get("name"), request.get("args"), kept)
        except queries.QueryError as e:
            reply = {"ok": False, "error": {"kind": e.kind, "message": e.message}}
        except Exception as e:
            reply = {"ok": False, "error": _exception(str(e) or type(e).__name__)}
        else:
            if isinstance(result, queries.WithBlob):
                result, blob = result.result, result.blob
            reply = {"ok": True, "result": result}
        try:
            write_frame(channel, {"id": request.get("id"), **reply}, blob)
        except (ValueError, TypeError, RecursionError) as e:
            # A reply that is not JSON (an infinity, a NaN, a number of numpy's,
            # half a character) is refused before a byte of it is sent: the query
            # failed, the worker did not.
            why = f"the reply to {request.get('name')} could not be written"
            try:
                failed = _exception(f"{why}: {e}")
                write_frame(channel, {"id": request.get("id"), "ok": False, "error": failed})
            except (ValueError, TypeError, RecursionError):
                # Nor can what went wrong be: every query has its one reply all the same.
                failed = {"kind": "exception", "message": why.encode("ascii", "backslashreplace").decode()}
                write_frame(channel, {"id": _plain(request.get("id")), "ok": False, "error": failed})


def _refuse_unread(channel: Any, message: str) -> None:
    write_frame(channel, {"id": None, "ok": False, "error": {"kind": "bad_request", "message": message}})


def _plain(id: Any) -> Any:
    """The id of a request, or None for one that cannot be written back."""
    try:
        return id if isinstance(id, (int, str)) and str(id).isascii() else None
    except ValueError:
        # An integer of more digits than Python writes.
        return None


def _exception(message: str) -> dict[str, str]:
    return {"kind": "exception", "message": message, "traceback": traceback.format_exc()}


def _flush_output() -> None:
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.flush()
        except Exception:
            pass
