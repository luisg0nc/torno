"""The manual's box with a lid, and the four screws that would hold it, which are bought."""

from dataclasses import dataclass

from bd_warehouse.fastener import SocketHeadCapScrew
from build123d import Axis, Box, Location, Pos, Rot, fillet


@dataclass(frozen=True)
class Params:
    width: float = 60.0
    depth: float = 40.0
    height: float = 30.0
    wall: float = 2.0
    lid_height: float = 4.0
    clearance: float = 0.2
    rounding: float = 1.0


def make_tub(p: Params):
    outer = Box(p.width, p.depth, p.height)
    inner = Pos(0, 0, p.wall) * Box(p.width - 2 * p.wall, p.depth - 2 * p.wall, p.height)
    return fillet((outer - inner).edges().filter_by(Axis.Z), p.rounding)


def make_lid(p: Params):
    plate = Box(p.width, p.depth, p.wall)
    lip = Box(p.width - 2 * p.wall - 2 * p.clearance,
              p.depth - 2 * p.wall - 2 * p.clearance,
              p.lid_height - p.wall)
    lip = Pos(0, 0, -(p.lid_height - p.wall) / 2 - p.wall / 2) * fillet(lip.edges().filter_by(Axis.Z), p.rounding)
    return plate + lip


def assembly(p: Params):
    lid = make_lid(p).moved(Location((0, 0, p.height / 2 + p.wall / 2)))
    return {"tub": make_tub(p), "lid": lid}


def printables(p: Params):
    return {"tub": make_tub(p), "lid": Rot(180, 0, 0) * make_lid(p)}


def references(p: Params):
    screw = SocketHeadCapScrew(size="M3-0.5", length=8, fastener_type="iso4762")
    top = p.height / 2 + p.wall
    x, y = p.width / 2 - 6, p.depth / 2 - 6
    at = [(-x, -y), (x, -y), (-x, y), (x, y)]
    return {f"screw_{n + 1}": Pos(x_, y_, top) * screw for n, (x_, y_) in enumerate(at)}
