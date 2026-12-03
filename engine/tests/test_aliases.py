"""A tag is an alias in the ref map: ``<part>/@<tag>`` leads to the faces of it that the map names, so the app can light,
frame and pick it. What of a tag the map cannot name (an edge, a face past the map's limit) is not in the alias."""

import re

import pytest

from torno_kernel import glb
from torno_kernel.loader import load_model
from torno_kernel.tess import build_scene

# The app's rule for a rest, which a name and a lead of an alias both are.
REST = re.compile(r"\S{1,198}")


def drawn(ws):
    layouts, *_ = load_model(ws / "tagged", "tagged.py")
    scene, blob, _ = build_scene(layouts, "tagged.py")
    _, refs, _ = glb.of_scene(scene, blob)
    return scene, refs


def test_a_tag_of_faces_is_an_alias_of_those_faces(ws):
    scene, refs = drawn(ws)
    block = next(p for p in scene["parts"] if p["name"] == "block")
    faces = {tag: [f"block/F{n}" for n in named["faces"]] for tag, named in block["tags"].items() if "faces" in named}
    assert refs["aliases"] == {f"block/@{tag}": rests for tag, rests in faces.items()}
    assert len(refs["aliases"]["block/@ends"]) == 2


def test_a_tag_of_edges_alone_has_no_alias(ws):
    _, refs = drawn(ws)
    assert "block/@rim" not in refs["aliases"]


def test_every_lead_is_named_by_the_map_and_no_alias_is_a_name_of_it(ws):
    _, refs = drawn(ws)
    named = {*refs["nodes"].values(), *(r["ref"] for r in refs["ranges"])}
    for alias, leads in refs["aliases"].items():
        assert REST.fullmatch(alias) and alias not in named
        assert 1 <= len(leads) <= glb.MOST_LEAD and set(leads) <= named
    assert not set(refs["aliases"]) & {lead for leads in refs["aliases"].values() for lead in leads}


def test_a_face_past_the_maps_limit_is_left_out_of_its_tag_and_a_tag_with_none_has_no_alias(ws, monkeypatch):
    # The faces of the block come first, in order: with room for the first three, a tag of a later face has none.
    monkeypatch.setattr(glb, "MOST_RANGES", 3)
    scene, refs = drawn(ws)
    block = next(p for p in scene["parts"] if p["name"] == "block")
    kept = {r["ref"] for r in refs["ranges"]}
    for tag, named in block["tags"].items():
        leads = [f"block/F{n}" for n in named.get("faces", []) if f"block/F{n}" in kept]
        assert refs["aliases"].get(f"block/@{tag}", []) == leads


def test_a_map_with_no_ranges_has_no_aliases(ws, monkeypatch):
    monkeypatch.setattr(glb, "MOST_RANGES", 0)
    _, refs = drawn(ws)
    assert "aliases" not in refs


def test_a_model_with_no_tags_has_no_aliases_key(ws):
    layouts, *_ = load_model(ws / "grouped", "grouped.py")
    scene, blob, _ = build_scene(layouts, "grouped.py")
    _, refs, _ = glb.of_scene(scene, blob)
    assert "aliases" not in refs


def test_an_alias_leads_to_at_most_64_faces_and_a_map_has_at_most_2000():
    ranged = {"big": set(range(200)), "small": {0}}
    tags = {"big": {"all": {"faces": list(range(200))}}, "small": {"one": {"faces": [0, 1]}}}
    made = glb.tag_aliases([("big", tags["big"]), ("small", tags["small"])], ranged)
    assert made["big/@all"] == [f"big/F{n}" for n in range(64)]
    assert made["small/@one"] == ["small/F0"]
    many = {f"t{i}": {"faces": [0]} for i in range(2100)}
    assert len(glb.tag_aliases([("p", many)], {"p": {0}})) == 2000


def test_a_tag_whose_rest_is_too_long_for_the_app_has_no_alias():
    long = "t" * 193  # with "part/@" that is 199 characters
    made = glb.tag_aliases([("part", {long: {"faces": [0]}, "ok": {"faces": [0]}})], {"part": {0}})
    assert list(made) == ["part/@ok"]


@pytest.mark.parametrize("edges", [{"edges": [0]}, {"faces": [], "edges": [3]}])
def test_a_tag_with_edges_and_no_face_has_no_alias(edges):
    assert glb.tag_aliases([("p", {"rim": edges})], {"p": {0, 1}}) == {}
