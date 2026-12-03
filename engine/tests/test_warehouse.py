"""bd_warehouse (fasteners, bearings, flanges, pipes, threads, sprockets) in the engine: what the lock holds, that
each module makes a solid at an asked size, and that a library part's material reaches nothing a build tells."""

import importlib
import json
import tomllib
from pathlib import Path

import pytest
from build123d import MM, Edge, Part

from torno_kernel import glb
from torno_kernel.tess import build_scene

ENGINE = Path(__file__).parent.parent


def screw():
    from bd_warehouse.fastener import SocketHeadCapScrew

    return SocketHeadCapScrew(size="M5-0.8", length=20 * MM, fastener_type="iso4762")


def bearing():
    from bd_warehouse.bearing import SingleRowDeepGrooveBallBearing

    return SingleRowDeepGrooveBallBearing(size="M8-22-7", bearing_type="SKT")  # a 608


def flange():
    from bd_warehouse.flange import SlipOnFlange

    return SlipOnFlange(nps="2", flange_class=150)


def pipe():
    from bd_warehouse.pipe import Pipe

    return Pipe(nps="1", material="copper", identifier="K", path=Edge.make_line((0, 0, 0), (0, 0, 50)))


def thread():
    from bd_warehouse.thread import IsoThread

    return IsoThread(major_diameter=10 * MM, pitch=1.5 * MM, length=12 * MM, external=True, end_finishes=("fade", "fade"))


def sprocket():
    from bd_warehouse.sprocket import Sprocket

    return Sprocket(num_teeth=16)


MODULES = {
    "fastener": screw,
    "bearing": bearing,
    "flange": flange,
    "pipe": pipe,
    "thread": thread,
    "sprocket": sprocket,
}


def test_the_lock_pins_bd_warehouse():
    lock = tomllib.loads((ENGINE / "uv.lock").read_text())
    versions = {package["name"]: package["version"] for package in lock["package"]}
    assert versions["bd-warehouse"] == "0.4.0"


@pytest.mark.parametrize("module", MODULES)
def test_a_module_makes_one_thing_at_an_asked_size(module):
    importlib.import_module(f"bd_warehouse.{module}")
    thing = MODULES[module]()
    assert isinstance(thing, Part)
    assert thing.is_valid
    assert thing.volume > 0


def test_a_screw_is_the_size_asked():
    box = screw().bounding_box()
    # An M5 x 20 socket head: 20 mm of shank under a 5 mm head, 8.5 mm across (8.7 as drawn).
    assert box.size.Z == pytest.approx(25, abs=0.5)
    assert max(box.size.X, box.size.Y) == pytest.approx(8.5, abs=0.5)


def test_a_608_is_22_across_and_7_high():
    box = bearing().bounding_box()
    assert (round(box.size.X), round(box.size.Y)) == (22, 22)
    assert box.size.Z == pytest.approx(7, abs=0.1)


def materials_of(thing) -> list:
    return [part.material for part in [thing, *thing.descendants] if getattr(part, "material", None) is not None]


@pytest.mark.parametrize("module", ["fastener", "bearing", "pipe"])
def test_a_library_part_that_carries_a_material_gives_the_same_scene_with_it_taken_off(module):
    """The material of a library part is a label on the object, with real numbers in it (a density, a strength).
    A build's scene, its ``.glb`` and its ref map are the same with it and without it, and the ``.glb`` says
    nothing of a material but the colours torno gives."""
    outcomes = []
    for strip in (False, True):
        thing = MODULES[module]()
        if not strip:
            assert materials_of(thing), "the part carries a material"
        else:
            for part in [thing, *thing.descendants]:
                if getattr(part, "material", None) is not None:
                    part.material = None
            assert not materials_of(thing)
        scene, blob, _ = build_scene({"main": {"p": thing}}, "m.py")
        data, refs, _ = glb.of_scene(scene, blob)
        outcomes.append((data, json.dumps(refs, sort_keys=True), json.dumps(scene, sort_keys=True, default=str)))
    assert outcomes[0] == outcomes[1]

    data = outcomes[0][0]
    document = json.loads(data[20 : 20 + int.from_bytes(data[12:16], "little")])
    for key in ("extensions", "extensionsUsed", "textures", "images"):
        assert key not in document
    for material in document["materials"]:
        assert set(material) <= {"name", "pbrMetallicRoughness", "doubleSided"}


def test_the_engine_never_reads_a_materials_label():
    """Nothing of torno_kernel reads a part's ``.material`` or bd_materials: what a library part carries stays on the
    part. (``scans.py`` reads the material of an imported mesh, which is trimesh's and no part's.)"""
    for path in (ENGINE / "src" / "torno_kernel").rglob("*.py"):
        text = path.read_text()
        if path.name != "scans.py":
            assert ".material" not in text, path.name
        assert "bd_materials" not in text and "threejs_materials" not in text, path.name


OFFLINE = '''
import socket, sys

attempts = []


def refuse(what):
    def refused(*args, **kwargs):
        attempts.append(what)
        raise OSError("offline: " + what + " refused")

    return refused


for owner, name in [(socket.socket, "connect"), (socket.socket, "connect_ex"), (socket, "getaddrinfo"),
                    (socket, "gethostbyname"), (socket, "create_connection")]:
    setattr(owner, name, refuse(name))

import tempfile
from pathlib import Path

import build123d
import bd_warehouse.bearing, bd_warehouse.fastener, bd_warehouse.flange, bd_warehouse.pipe
import bd_warehouse.sprocket, bd_warehouse.thread
sys.path.insert(0, sys.argv[1])
import test_warehouse as t

out = Path(tempfile.mkdtemp())
for name, make in t.MODULES.items():
    part = make()
    build123d.export_gltf(part, str(out / (name + ".glb")), binary=True)
    build123d.export_step(part, str(out / (name + ".step")))
assert not attempts, attempts
print("offline ok")
'''


@pytest.mark.offline
def test_importing_and_making_library_parts_and_exporting_them_never_reaches_for_the_network(tmp_path):
    """build123d reaches bd_materials and threejs_materials, which can fetch over the network: nothing here may.
    Every way a socket is opened or a name looked up refuses, and a part of each module is made and exported."""
    import subprocess
    import sys

    done = subprocess.run(
        [sys.executable, "-c", OFFLINE, str(Path(__file__).parent)],
        cwd=tmp_path,
        capture_output=True,
        text=True,
        timeout=300,
    )
    assert done.returncode == 0 and "offline ok" in done.stdout, done.stdout + done.stderr
