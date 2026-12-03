"""What a part reads of another item: its solids as its newest good build wrote them, in that item's own frame."""

import json
import math
from pathlib import Path

import pytest
from build123d import Box, Cylinder, Pos
from kclient import Kernel

from torno_kernel import queries
from torno_kernel.loader import LoadError, load_scene
from torno_kernel.tess import build_scene


def written(tmp_path: Path) -> Path:
    """The solids of a lid and a post, as a build of an item writes them (``solids``), in a folder of the build."""
    layouts = {"assembly": {"lid": Pos(0, 0, 10) * Box(40, 30, 4), "post": Cylinder(3, 20)}, "print": {"lid": Box(40, 30, 4)}}
    kept = {}
    _, _, shapes = build_scene(layouts, "lid.py", kept)
    folder = tmp_path / "out" / "solids"
    told = queries.run(shapes, "solids", {"layout": "assembly", "dir": str(folder)}, kept)
    assert told == {"parts": ["lid", "post"]}
    return folder


def test_a_build_writes_each_part_of_its_first_layout_as_a_file_of_its_solids_and_an_index(tmp_path):
    folder = written(tmp_path)
    assert sorted(path.name for path in folder.iterdir()) == ["index.json", "lid.brep", "post.brep"]
    index = json.loads((folder / "index.json").read_text())
    assert index == {"format": 1, "layout": "assembly", "parts": [{"name": "lid", "file": "lid.brep"}, {"name": "post", "file": "post.brep"}]}


@pytest.mark.parametrize("args", [{}, {"layout": "assembly"}, {"dir": "x"}, {"layout": 3, "dir": "x"}, {"layout": "none", "dir": "x"}])
def test_it_refuses_what_it_is_not_asked_in_words(tmp_path, args):
    layouts = {"assembly": {"lid": Box(1, 1, 1)}}
    _, _, shapes = build_scene(layouts, "lid.py", {})
    with pytest.raises(queries.QueryError) as info:
        queries.run(shapes, "solids", {**args, **({"dir": str(tmp_path / "x")} if args.get("dir") else {})}, {})
    assert info.value.kind == "bad_request"


def test_a_query_with_solids_in_is_answered_from_what_an_earlier_build_kept_and_not_from_the_shapes_held(tmp_path):
    folder = str(written(tmp_path))
    # What the worker holds now: a later build, in which the lid is another size and the post is gone.
    _, _, held = build_scene({"assembly": {"lid": Box(2, 2, 2)}}, "lid.py", kept := {})
    plane = {"origin": [0, 0, 10], "normal": [0, 0, 1]}
    cut = queries.run(held, "section", {"layout": "assembly", "plane": plane, "parts": ["lid", "post"], "solidsIn": folder}, kept)
    assert [(part["part"], part["area"]) for part in cut["parts"]] == [("lid", pytest.approx(40 * 30)), ("post", pytest.approx(math.pi * 9))]
    measured = queries.run(held, "measure", {"kind": "bbox", "a": {"ref": "assembly:lid"}, "solidsIn": folder}, kept)
    assert measured["size"] == pytest.approx([40, 30, 4])
    face = queries.run(held, "describe", {"ref": "assembly:lid/F0", "solidsIn": folder}, kept)
    found = queries.run(
        held, "refind", {"layout": "assembly", "members": [{"part": "lid", "kind": "face", "point": face["center"], "type": "PLANE", "within": 0.5}], "solidsIn": folder}, kept
    )
    assert found["members"][0]["ref"] == "lid/F0"
    # What the worker holds is answered as it was.
    assert queries.run(held, "measure", {"kind": "bbox", "a": {"ref": "assembly:lid"}}, kept)["size"] == pytest.approx([2, 2, 2])


def test_the_worker_of_a_later_build_cuts_what_an_earlier_one_kept(tmp_path):
    body = "    return {{'post': Box({side}, {side}, 10)}}"
    kernel = Kernel()
    try:
        model(tmp_path, body.format(side=4))
        assert kernel.build(tmp_path, "lamp.py")[0]["ok"]
        folder = str(tmp_path / "out" / "solids")
        assert kernel.query(tmp_path, "solids", {"layout": "assembly", "dir": folder})["ok"]
        # A source of another length: one of the same, written within the second, may be taken for the first.
        model(tmp_path, body.format(side=12))
        assert kernel.build(tmp_path, "lamp.py")[0]["ok"]
        cut = {"layout": "assembly", "plane": {"origin": [0, 0, 0], "normal": [0, 0, 1]}}
        # Asked twice: what was read is kept for the next question.
        for _ in range(2):
            assert kernel.query(tmp_path, "section", {**cut, "solidsIn": folder})["result"]["parts"][0]["area"] == pytest.approx(16)
        assert kernel.query(tmp_path, "section", cut)["result"]["parts"][0]["area"] == pytest.approx(144)
    finally:
        kernel.close()


@pytest.mark.parametrize("folder", ["nowhere", 3, ""])
def test_a_query_with_solids_in_a_folder_that_has_none_is_refused_in_words(tmp_path, folder):
    _, _, held = build_scene({"assembly": {"lid": Box(1, 1, 1)}}, "lid.py", {})
    where = str(tmp_path / folder) if isinstance(folder, str) and folder else folder
    with pytest.raises(queries.QueryError) as info:
        queries.run(held, "section", {"layout": "assembly", "plane": {"origin": [0, 0, 0], "normal": [0, 0, 1]}, "solidsIn": where}, {})
    assert info.value.kind == "bad_request"


def model(tmp_path: Path, body: str, name: str = "lamp.py") -> None:
    (tmp_path / name).write_text(
        "from dataclasses import dataclass\nfrom build123d import Box\nfrom torno_items import read_item\n\n"
        f"@dataclass(frozen=True)\nclass Params:\n    gap: float = 2\n\n\ndef assembly(p):\n{body}\n"
    )


def test_a_model_reads_the_solids_of_another_item_as_it_stands_in_that_items_frame(tmp_path):
    folder = written(tmp_path)
    model(tmp_path, '    lid = read_item("lid")["lid"]\n    return {"lid-again": lid, "cover": Box(10, 10, 1)}')
    scene = load_scene(tmp_path, "lamp.py", reads={"lid": str(folder)})
    lid = scene["assembly"]["lid-again"]
    assert lid.volume == pytest.approx(40 * 30 * 4, rel=1e-6)
    # Where the other item stands in its own frame, not where it is in the Assembly: the lid was built 10 mm up.
    assert lid.center().Z == pytest.approx(10, abs=1e-6)
    assert lid.bounding_box().min.X == pytest.approx(-20, abs=1e-6)


def test_it_answers_every_part_of_the_item_by_name(tmp_path):
    folder = written(tmp_path)
    model(tmp_path, '    others = read_item("lid")\n    assert sorted(others) == ["lid", "post"], sorted(others)\n    return {"post": others["post"]}')
    assert list(load_scene(tmp_path, "lamp.py", reads={"lid": str(folder)})["assembly"]) == ["post"]


def test_an_item_that_was_not_handed_over_is_said_in_words_with_how_to_read_it(tmp_path):
    model(tmp_path, '    read_item("lid")\n    return {"cover": Box(10, 10, 1)}')
    with pytest.raises(LoadError) as info:
        load_scene(tmp_path, "lamp.py", reads={})
    assert info.value.kind == "exception"
    assert "read_item('lid')" in info.value.message
    assert "string" in info.value.message


@pytest.mark.parametrize("call", ['read_item(name)', 'read_item("li" + "d")', 'read_item(f"{name}")', "read_item(3)"])
def test_an_id_that_is_not_a_string_in_the_call_fails_the_build_saying_so(tmp_path, call):
    folder = written(tmp_path)
    # The folder of "lid" is handed (a literal elsewhere would hand it), but this call's id is made in code.
    model(tmp_path, f'    name = "lid"\n    {call}\n    return {{"cover": Box(10, 10, 1)}}')
    with pytest.raises(LoadError) as info:
        load_scene(tmp_path, "lamp.py", reads={"other": str(folder)})
    assert info.value.kind == "exception"
    assert "has to be written as a string in the call" in info.value.message
    assert "made in code" in info.value.message


def test_an_item_with_no_solids_written_is_said_in_words(tmp_path):
    empty = tmp_path / "out" / "solids"
    empty.mkdir(parents=True)
    model(tmp_path, '    read_item("lid")\n    return {"cover": Box(10, 10, 1)}')
    with pytest.raises(LoadError) as info:
        load_scene(tmp_path, "lamp.py", reads={"lid": str(empty)})
    assert "lid" in info.value.message and "built again" in info.value.message


def test_what_one_load_was_handed_is_not_there_for_the_next(tmp_path):
    folder = written(tmp_path)
    model(tmp_path, '    return {"lid": read_item("lid")["lid"]}', "one.py")
    model(tmp_path, '    return {"lid": read_item("lid")["lid"]}', "two.py")
    load_scene(tmp_path, "one.py", reads={"lid": str(folder)})
    with pytest.raises(LoadError):
        load_scene(tmp_path, "two.py", reads={})
