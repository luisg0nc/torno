"""A model's own names for faces and edges: ``tags(p, parts)``, read by the loader, matched to the kernel's order and
told on the scene's parts."""

import re

import pytest

from torno_kernel import topo
from torno_kernel.loader import LoadError, load_model
from torno_kernel.tess import build_scene


def load(ws, overrides=None):
    scene, *_ = load_model(ws / "tagged", "tagged.py", overrides)
    return scene


def test_tags_are_matched_to_the_kernels_numbers(ws):
    scene = load(ws)
    tagged = scene.tags[("assembly", "block")]
    block = scene["assembly"]["block"]
    assert set(tagged) == {"top", "bore", "rim", "ends"}
    # The top is the face of the highest centre; the kernel's number of it is the one told.
    (top,) = tagged["top"]["faces"]
    assert topo.faces(block)[top].IsSame(block.faces().sort_by(lambda f: f.center().Z)[-1].wrapped)
    assert tagged["top"] == {"faces": [top]}
    assert len(tagged["rim"]["edges"]) == 1 and "faces" not in tagged["rim"]
    assert len(tagged["ends"]["faces"]) == 2


def test_a_part_with_no_tags_has_none(ws):
    scene = load(ws)
    assert ("assembly", "pin") not in scene.tags


def test_each_layout_is_matched_on_its_own_shapes(ws):
    scene = load(ws)
    # The print layout's block is moved, so it is another shape: matched there, on what that layout holds.
    assert ("print", "block") in scene.tags
    assert scene.tags[("print", "block")] == scene.tags[("assembly", "block")]


def test_the_scene_tells_tags_on_the_part(ws):
    scene, _, _ = build_scene(load(ws), "tagged.py")
    parts = {(p["layout"], p["name"]): p for p in scene["parts"]}
    assert parts[("assembly", "block")]["tags"]["top"]["faces"]
    assert "tags" not in parts[("assembly", "pin")]


def test_a_tag_follows_its_face_through_a_rebuild_that_renumbers_faces(ws):
    plain = load(ws).tags[("assembly", "block")]
    notched = load(ws, {"notch": True}).tags[("assembly", "block")]
    # The notch adds faces, so the kernel numbers the top otherwise; the tag still names the top.
    assert notched["top"] != plain["top"]
    scene = load(ws, {"notch": True})
    block = scene["assembly"]["block"]
    (top,) = notched["top"]["faces"]
    assert topo.faces(block)[top].IsSame(block.faces().sort_by(lambda f: f.center().Z)[-1].wrapped)


def test_no_tags_function_gives_none(ws):
    scene, *_ = load_model(ws / "grouped", "grouped.py")
    assert scene.tags == {}


def failing(ws, tmp_path, body, name="t.py"):
    src = (ws / "tagged" / "tagged.py").read_text()
    head, _, _ = src.partition("def tags(p, parts):")
    (tmp_path / name).write_text(head + "def tags(p, parts):\n" + body)
    with pytest.raises(LoadError) as e:
        load_model(tmp_path, name)
    assert e.value.kind == "exception"
    return e.value.message


@pytest.mark.parametrize(
    "body, said",
    [
        ('    return {"block": {"top": parts["pin"].faces()[0]}}', "tags(): block/@top is a face that block does not have"),
        ('    return {"block": {"top": Box(1, 1, 1)}}', "tags(): block/@top is Box, not a face or an edge of block"),
        ('    return {"block": {"top": parts["block"].solids()[0]}}', "not a face or an edge of block"),
        ('    return {"block": {"top": []}}', "tags(): block/@top is an empty list"),
        ('    return {"block": {"a b": parts["block"].faces()[0]}}', "'a b' is no tag name of block"),
        ('    return {"block": {"1st": parts["block"].faces()[0]}}', "'1st' is no tag name of block"),
        ('    return {"lid": {"top": parts["block"].faces()[0]}}', "tags() names lid, which no layout has; parts: block, pin"),
        ('    return [1]', "tags() must return a dict of part name to a dict of tag name"),
        ('    return {"block": [1]}', "tags() must return a dict of part name to a dict of tag name"),
        ('    return 1 / 0', "division by zero"),
    ],
)
def test_a_bad_tag_fails_the_build_in_words(ws, tmp_path, body, said):
    assert said in failing(ws, tmp_path, body)


def test_a_stale_tag_says_how_it_came_to_be(ws, tmp_path):
    said = failing(ws, tmp_path, '    return {"block": {"top": parts["pin"].faces()[0]}}')
    assert "the tag is stale" in said
    assert re.search(r"block has \d+ faces", said)
