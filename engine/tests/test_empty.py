"""A model file with no statement in it, such as a new part's, builds to nothing: it is no failure."""

import pytest
from kclient import Kernel

from torno_kernel.loader import LoadError, load_scene

EMPTY = {
    "comments": "# The model of this part. Nothing is built from it yet.\n#\n# Write it here.\n",
    "a docstring": '"""The model of this part."""\n\n# Write it here.\n',
    "nothing at all": "",
}


@pytest.fixture
def fresh():
    k = Kernel()
    yield k
    k.close()


@pytest.mark.parametrize("source", EMPTY.values(), ids=EMPTY.keys())
def test_a_source_with_no_statement_loads_as_no_layout(tmp_path, source):
    (tmp_path / "lid.py").write_text(source)
    assert load_scene(tmp_path, "lid.py") == {}


@pytest.mark.parametrize("source", ["x = 1\n", "import math\n", "def assembly(p):\n    return {}\n"])
def test_a_source_that_says_something_and_gives_no_shape_still_fails(tmp_path, source):
    (tmp_path / "lid.py").write_text(source)
    with pytest.raises(LoadError) as info:
        load_scene(tmp_path, "lid.py")
    assert info.value.kind == "no_scene"


def test_the_build_of_an_empty_source_is_ok_with_no_part_and_no_glb(tmp_path, fresh):
    folder = tmp_path / "lid"
    folder.mkdir()
    (folder / "lid.py").write_text(EMPTY["comments"])
    reply, blob = fresh.build(folder, "lid.py")
    assert reply["ok"] is True, reply
    scene = reply["scene"]
    assert (scene["layouts"], scene["parts"], blob) == ([], [], b"")
    assert not {"glb", "refMap", "layout"} & scene.keys()
