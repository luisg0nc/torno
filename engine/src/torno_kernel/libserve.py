"""The library's process: ``python -m torno_kernel.libserve`` answers searches, descriptions and pictures of the library
(``library.py``) in the frames the kernel speaks (``frames.py``), one request at a time.

It is a process of its own, not the kernel's: the kernel builds one model for each folder and answers about it, and the
library has no model. A picture is made in the folder the request names, and a request that takes too long is ended
by ending this process, which the toolkit then starts again.
"""

import os
import sys
from typing import Any, BinaryIO

from .frames import read_frame, write_frame


class BadRequest(Exception):
    """A request that is not one of the four this process answers, said as it is."""


def handle(request: Any) -> dict[str, Any]:
    """The reply to a request: ``ok`` with a ``result``, or not, with an ``error`` that says why in words."""
    from . import library

    id = request.get("id") if isinstance(request, dict) else None
    try:
        if not isinstance(request, dict):
            raise BadRequest("a request must be a JSON object")
        op = request.get("op")
        if op == "search":
            query, limit = request.get("query"), request.get("limit")
            if not isinstance(query, str) or not isinstance(limit, int) or isinstance(limit, bool) or limit < 1:
                raise BadRequest("search needs a query, a string, and a limit, a whole number of 1 or more")
            result = library.search(query, limit)
        elif op == "describe":
            result = library.describe(_string(request, "entry"))
        elif op == "preview":
            result = library.preview(_string(request, "entry"), _string(request, "out"))
        elif op == "preview_part":
            result = library.preview_part(_string(request, "dir"), _string(request, "out"))
        else:
            raise BadRequest(f"unknown op {op!r}")
        return {"id": id, "ok": True, "result": result}
    except BadRequest as e:
        return {"id": id, "ok": False, "error": {"kind": "bad_request", "message": str(e)}}
    except KeyError as e:
        return {"id": id, "ok": False, "error": {"kind": "no_entry", "message": str(e.args[0]) if e.args else "no such entry"}}
    except Exception as e:  # a part of a person's, a library that cannot make one: said, never a crash
        return {"id": id, "ok": False, "error": {"kind": "failed", "message": f"{type(e).__name__}: {e}"}}


def _string(request: dict[str, Any], name: str) -> str:
    value = request.get(name)
    if not isinstance(value, str) or not value:
        raise BadRequest(f"{request.get('op')} needs {name}, a string")
    return value


def serve(source: BinaryIO, sink: BinaryIO) -> int:
    from . import library
    from .fonts import register_given

    try:
        register_given()  # the person's own fonts, in a container, for a shelf part's picture with text
    except Exception as e:
        print(f"the fonts handed to the engine could not be read: {type(e).__name__}: {e}", file=sys.stderr, flush=True)
    try:
        library.families()  # the cost of the imports is paid before the first request, not by it
    except Exception as e:
        # An environment without bd_warehouse fails what asks for the library, in words, at each request: a shelf part's
        # picture, which this process draws too, needs none of it.
        print(f"the library could not be read: {type(e).__name__}: {e}", file=sys.stderr, flush=True)
    write_frame(sink, {"event": "ready"})
    while True:
        try:
            frame = read_frame(source)
        except EOFError:
            return 1
        if frame is None:
            return 0
        request, _ = frame
        if isinstance(request, dict) and request.get("op") == "shutdown":
            return 0
        write_frame(sink, handle(request))


def main() -> int:
    # The real stdout is for frames; whatever an import or a part prints goes to stderr.
    sink = os.fdopen(os.dup(1), "wb")
    os.dup2(2, 1)
    return serve(sys.stdin.buffer, sink)


if __name__ == "__main__":
    sys.exit(main())
