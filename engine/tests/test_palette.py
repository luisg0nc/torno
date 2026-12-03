"""The colours a piece is given when the model gives it none (``colours.PALETTE``): each has to stand off what a piece
is drawn on in both of MOLDA's themes, and none may be taken for the selection, which is drawn in the accent."""

import colorsys
import re
from pathlib import Path

import pytest

from torno_kernel import colours

# MOLDA's tokens, light and dark, as ``host/src/renderer/styles/tokens.css`` has them: ``--sunk`` is behind the 3D
# view, and a picture of it is painted on ``--ground``.
GROUNDS = {
    "light": {"--ground": "#DCE0E2", "--sunk": "#D2D7DA"},
    "dark": {"--ground": "#1C2124", "--sunk": "#171B1D"},
}
ACCENT = "#F5C400"
# WCAG's least contrast for a shape that carries meaning (1.4.11).
LEAST = 3.0
# How far, in degrees of hue, a colour stays from the accent: no yellow, gold, amber, orange or olive.
HUE_FROM_ACCENT = 35


def rgb(colour: str) -> list[float]:
    return [int(colour[at : at + 2], 16) / 255 for at in (1, 3, 5)]


def luminance(colour: str) -> float:
    r, g, b = (c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in rgb(colour))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def contrast(a: str, b: str) -> float:
    high, low = sorted((luminance(a), luminance(b)), reverse=True)
    return (high + 0.05) / (low + 0.05)


def hue(colour: str) -> float:
    return colorsys.rgb_to_hls(*rgb(colour))[0] * 360


def test_the_palette_is_ten_colours_each_its_own():
    assert len(set(colours.PALETTE)) == len(colours.PALETTE) == 10
    assert all(re.fullmatch(r"#[0-9a-f]{6}", colour) for colour in colours.PALETTE)


@pytest.mark.parametrize("colour", getattr(colours, "PALETTE", ["#000000"]))
def test_a_palette_colour_reads_on_both_themes_grounds(colour):
    told = {f"{theme} {token}": round(contrast(colour, ground), 2) for theme, of in GROUNDS.items() for token, ground in of.items()}
    assert min(told.values()) >= LEAST, told


@pytest.mark.parametrize("colour", getattr(colours, "PALETTE", [ACCENT]))
def test_a_palette_colour_is_nowhere_near_the_accent(colour):
    apart = abs((hue(colour) - hue(ACCENT) + 180) % 360 - 180)
    assert apart >= HUE_FROM_ACCENT, round(apart)


def test_these_are_the_apps_grounds_and_accent():
    """Only in MOLDA's own repository: torno also stands alone, with no host beside it."""
    tokens = Path(__file__).parents[4] / "host/src/renderer/styles/tokens.css"
    if not tokens.is_file():
        pytest.skip("no host beside this engine")
    light, dark = tokens.read_text().split("@media (prefers-color-scheme: dark)")
    for theme, said in (("light", light), ("dark", dark)):
        for token, value in GROUNDS[theme].items():
            assert re.findall(rf"{token}: (#[0-9A-Fa-f]{{6}});", said) == [value]
    assert f"--accent: {ACCENT};" in light
