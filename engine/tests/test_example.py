import time
from pathlib import Path

import build123d  # noqa: F401  (imported once by the worker long before a model loads: not part of the time)
import pytest

from torno_kernel.loader import choose_model, load_scene

# The torno-model skill's first worked example, which is Claude's to start a model from.
EXAMPLE = Path(__file__).parents[2] / "skill" / "torno-model" / "example.py"


def test_the_skills_example_builds_through_the_loader_as_one_placeholder_part(tmp_path):
    (tmp_path / "cable-clip.py").write_text(EXAMPLE.read_text())
    assert choose_model(tmp_path).name == "cable-clip.py"
    started = time.monotonic()
    scene = load_scene(tmp_path, "cable-clip.py")
    assert time.monotonic() - started < 1.0
    assert list(scene) == ["assembly"]
    assert list(scene["assembly"]) == ["placeholder"]
    cube = scene["assembly"]["placeholder"]
    box = cube.bounding_box()
    assert (box.size.X, box.size.Y, box.size.Z) == pytest.approx((20, 20, 20))
    # Filleted by 1 mm: less than a sharp cube, more than a ball.
    assert 0.98 * 8000 < cube.volume < 8000
