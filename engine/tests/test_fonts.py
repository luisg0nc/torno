"""The person's own font folders, handed to an engine in a container, are registered before any model is built."""

import os
from pathlib import Path

import build123d
from fontTools.ttLib import TTFont

from torno_kernel import fonts

FAMILY = "Torno Folder Sans"


def _font_in(folder: Path) -> Path:
    """A copy of build123d's own font with a family no computer has, in a folder below ``folder``."""
    bundled = Path(build123d.__file__).parent / "data" / "fonts" / "reliefsingleline" / "ReliefSingleLineCAD-Regular.ttf"
    font = TTFont(bundled)
    for record in font["name"].names:
        if record.nameID in (1, 4, 16):
            record.string = FAMILY
        elif record.nameID == 6:
            record.string = FAMILY.replace(" ", "")
    below = folder / "deeper"
    below.mkdir(parents=True)
    path = below / "TornoFolderSans.ttf"
    font.save(path)
    return path


def test_nothing_is_registered_without_the_word(monkeypatch):
    monkeypatch.delenv(fonts.ENV, raising=False)
    assert fonts.register_given() == []


def test_a_font_in_a_folder_it_is_handed_is_found_by_its_family(tmp_path, monkeypatch):
    path = _font_in(tmp_path / "own")
    gone = tmp_path / "not-there"
    monkeypatch.setenv(fonts.ENV, os.pathsep.join([str(tmp_path / "own"), str(gone)]))
    assert FAMILY in fonts.register_given()
    text = build123d.Text("torno", 10, font=FAMILY)
    assert Path(text.font_path) == path
