"""torno's library over bd_warehouse: what there is, how it is searched and described, the picture of a family at a
size torno picks, the picture of a shelf part, and the process that answers all of them."""

import io
import json
import struct
import subprocess
import sys

import pytest

from torno_kernel import library
from torno_kernel.frames import read_frame, write_frame
from torno_kernel.libserve import handle, serve


def ids(query: str, limit: int = 50) -> list[str]:
    return [entry["id"] for entry in library.search(query, limit)["entries"]]


def test_the_six_modules_are_all_there_and_each_family_is_listed_once():
    found = library.families()
    assert len({one.id for one in found}) == len(found)
    assert {one.module for one in found} == set(library.MODULES)
    # Bases, holes to cut and helpers are no family.
    assert not {"fastener/Screw", "fastener/Nut", "fastener/ClearanceHole", "flange/Flange", "pipe/PipeSection"} & {one.id for one in found}
    # A nut with a flange is a nut, whatever its name ends with.
    assert next(one for one in found if one.id == "fastener/HexNutWithFlange").group == "Nuts"
    assert {one.group for one in found} == {"Screws", "Nuts", "Washers", "Bearings", "Flanges", "Pipes", "Threads", "Sprockets"}


def test_m5_screw_finds_the_socket_head_family_first():
    found = ids("M5 screw")
    assert found[0] == "fastener/SocketHeadCapScrew"
    assert all(library.family(one).group == "Screws" for one in found)


def test_a_screw_of_another_size_is_not_an_m5():
    # M5 is the word for M5, not for M5.5 or M50.
    assert "fastener/SocketHeadCapScrew" in ids("M5")
    entry = library.search("M10 hex nut", 5)["entries"][0]
    assert entry["id"] == "fastener/HexNut"


def test_a_word_that_nothing_answers_to_finds_nothing_and_an_empty_query_lists_everything():
    assert ids("zebra") == []
    assert ids("M5 bearing zebra") == []
    everything = library.search("", 5)
    assert len(everything["entries"]) == 5
    assert everything["more"] == len(library.families()) - 5


def test_the_words_a_person_says_find_the_module_that_has_them():
    assert "pipe/Pipe" in ids("pipe")
    assert "sprocket/Sprocket" in ids("chain sprocket")
    assert "bearing/SingleRowDeepGrooveBallBearing" in ids("ball bearing")
    assert "thread/IsoThread" in ids("iso thread")
    assert "flange/SlipOnFlange" in ids("flange")
    # plural and capitals do not matter
    assert ids("SCREWS")[0].startswith("fastener/")


def test_a_search_is_cut_at_the_limit_and_says_how_many_it_left_out():
    result = library.search("screw", 3)
    assert len(result["entries"]) == 3
    assert result["more"] == len(ids("screw")) - 3


def test_an_entry_is_one_line_of_at_most_300_characters_under_a_heading():
    for one in library.families():
        entry = library.search(one.name, 50)["entries"][0]
        assert 0 < len(entry["name"]) <= 120 and 0 < len(entry["line"]) <= 300 and "\n" not in entry["line"]
        assert entry["group"] == one.group


def test_describe_gives_the_parameters_of_a_screw_as_text():
    said = library.describe("fastener/SocketHeadCapScrew")
    words = said["words"]
    assert "Socket head cap screw" in words
    for parameter in ("size", "length", "fastener_type", "hand"):
        assert f"- {parameter}," in words
    assert "M5-0.8" in words and "iso4762" in words and "asme_b18.3" in words
    assert "length, number, in millimetres" in words
    assert "from bd_warehouse.fastener import SocketHeadCapScrew" in said["use"]
    assert "SocketHeadCapScrew(" in said["use"]


def test_describe_gives_a_pipe_its_choices_and_a_flange_its_classes():
    assert "- material, one of abs, copper" in library.describe("pipe/Pipe")["words"]
    flange = library.describe("flange/SlipOnFlange")["words"]
    assert "- flange_class, one of 150, 300" in flange
    assert "- face_type, one of Flat, Raised" in flange


def test_describe_of_every_family_fits_what_the_host_keeps():
    for one in library.families():
        said = library.describe(one.id)
        assert one.name in said["words"]
        assert len(said["words"].encode()) <= 4096, one.id
        assert 0 < len(said["use"]) <= 2000


def test_an_entry_that_is_not_there_is_said_in_words():
    with pytest.raises(KeyError, match="no entry"):
        library.describe("fastener/Nothing")


def test_the_example_each_entry_gives_makes_the_part_it_says(tmp_path):
    """What `describe` tells the agent to write is what the picture is made with, and it makes a solid."""
    for one in library.families():
        thing = library.make(one)
        assert thing.is_valid and thing.volume > 0, one.id
        arguments = library.describe(one.id)["use"].split("`")[3]
        namespace: dict = {}
        exec(f"from build123d import Edge\nfrom bd_warehouse.{one.module} import {one.cls.__name__}\nmade = {arguments}", namespace)
        assert namespace["made"].volume == pytest.approx(thing.volume)


def glb_ok(path) -> dict:
    data = path.read_bytes()
    magic, version, length = struct.unpack("<4sII", data[:12])
    assert magic == b"glTF" and version == 2 and length == len(data)
    json_length = struct.unpack("<I", data[12:16])[0]
    return json.loads(data[20 : 20 + json_length])


@pytest.mark.parametrize("entry", ["fastener/SocketHeadCapScrew", "bearing/SingleRowDeepGrooveBallBearing", "pipe/Pipe", "thread/IsoThread", "sprocket/Sprocket"])
def test_a_preview_is_a_glb_inside_out(entry, tmp_path):
    out = tmp_path / "out"
    out.mkdir()
    said = library.preview(entry, str(out))
    assert said == {"glb": "preview.glb"}
    document = glb_ok(out / "preview.glb")
    assert document["meshes"]
    assert [path.name for path in out.iterdir()] == ["preview.glb"]


def test_a_preview_is_made_of_a_family_at_a_size_torno_picks_which_is_small():
    box = library.make(library.family("fastener/SocketHeadCapScrew")).bounding_box()
    assert 10 < max(box.size.X, box.size.Y, box.size.Z) < 60


PART = '''"""M3 insert
Brass.
"""
from dataclasses import dataclass
from build123d import Cylinder


@dataclass
class Params:
    length: float = 5.7


def body(p):
    return Cylinder(2.1, p.length)
'''


def test_the_picture_of_a_shelf_part_is_its_body_at_its_defaults(tmp_path):
    folder = tmp_path / "m3"
    folder.mkdir()
    (folder / "part.py").write_text(PART)
    out = tmp_path / "out"
    out.mkdir()
    assert library.preview_part(str(folder), str(out)) == {"glb": "preview.glb"}
    assert glb_ok(out / "preview.glb")["meshes"]
    assert sorted(path.name for path in folder.iterdir()) == ["part.py"]  # it only reads


def test_a_shelf_part_that_cannot_be_made_is_said_in_words(tmp_path):
    folder = tmp_path / "bad"
    folder.mkdir()
    (folder / "part.py").write_text('"""Bad"""\nraise RuntimeError("no")\n')
    out = tmp_path / "out"
    out.mkdir()
    reply = handle({"id": 4, "op": "preview_part", "dir": str(folder), "out": str(out)})
    assert reply == {"id": 4, "ok": False, "error": {"kind": "failed", "message": "RuntimeError: no"}}


def test_a_missing_bd_warehouse_fails_the_library_alone(tmp_path, monkeypatch):
    # An environment made before bd_warehouse was in the lock: a shelf part's picture needs none of it.
    for name in [name for name in sys.modules if name.split(".")[0] == "bd_warehouse"]:
        monkeypatch.delitem(sys.modules, name)
    monkeypatch.setitem(sys.modules, "bd_warehouse", None)  # importing it now raises ModuleNotFoundError
    monkeypatch.setattr(library, "_families", None)
    folder = tmp_path / "m3"
    folder.mkdir()
    (folder / "part.py").write_text(PART)
    out = tmp_path / "out"
    out.mkdir()
    asked = io.BytesIO()
    write_frame(asked, {"id": 1, "op": "preview_part", "dir": str(folder), "out": str(out)})
    write_frame(asked, {"id": 2, "op": "search", "query": "M5 screw", "limit": 2})
    asked.seek(0)
    said = io.BytesIO()

    assert serve(asked, said) == 0

    said.seek(0)
    assert read_frame(said)[0] == {"event": "ready"}
    assert read_frame(said)[0] == {"id": 1, "ok": True, "result": {"glb": "preview.glb"}}
    assert glb_ok(out / "preview.glb")["meshes"]
    failed = read_frame(said)[0]
    assert failed["id"] == 2 and failed["ok"] is False
    assert "bd_warehouse" in failed["error"]["message"]


def test_handle_refuses_what_it_cannot_read_without_crashing():
    assert handle({"id": 1, "op": "search", "query": 5, "limit": 3})["error"]["kind"] == "bad_request"
    assert handle({"id": 2, "op": "nothing"})["error"]["message"] == "unknown op 'nothing'"
    assert handle([1])["ok"] is False
    assert handle({"id": 3, "op": "describe", "entry": "x/Y"})["error"]["kind"] == "no_entry"


def test_the_process_speaks_frames_and_leaves_when_asked(tmp_path):
    proc = subprocess.Popen([sys.executable, "-m", "torno_kernel.libserve"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, bufsize=0)
    try:
        ready, _ = read_frame(proc.stdout)
        assert ready == {"event": "ready"}
        write_frame(proc.stdin, {"id": 7, "op": "search", "query": "M5 screw", "limit": 2})
        reply, _ = read_frame(proc.stdout)
        assert reply["id"] == 7 and reply["ok"] is True
        assert reply["result"]["entries"][0]["id"] == "fastener/SocketHeadCapScrew"
        write_frame(proc.stdin, {"id": 8, "op": "describe", "entry": "bearing/SingleRowDeepGrooveBallBearing"})
        reply, _ = read_frame(proc.stdout)
        assert "size" in reply["result"]["words"]
        write_frame(proc.stdin, {"id": 9, "op": "shutdown"})
        assert proc.wait(10) == 0
    finally:
        proc.kill()
