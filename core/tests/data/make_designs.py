import json
import math
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).parent
LED = "LED_1206"
HOLDER = "Battery-Holder_Coin-Cell_CR2032_Linx_BAT-HLD-001"
SWITCH = "Switch_Slide_Top_CnK_JS102011SCQN_8.5x3.5mm"
RESISTOR = "R_1206"
LED_INSET = 0.55  # of the way from a tile's centroid to its corner

TETRA = {"vertices": [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]],
         "faces": [[0, 1, 2], [0, 3, 1], [0, 2, 3], [1, 3, 2]]}
CUBE = {"vertices": [[x, y, z] for x in (0, 1) for y in (0, 1) for z in (0, 1)],
        "faces": [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]]}


def flat_tiles(chitos, shape):
    with tempfile.TemporaryDirectory() as tmp:
        source, out = Path(tmp, "in.json"), Path(tmp, "out.json")
        source.write_text(json.dumps(shape))
        subprocess.run([chitos, "tiles", source, out], check=True)
        return [face["flat"] for face in json.loads(out.read_text())["faces"]]


def centroid(tile):
    return [sum(c[i] for c in tile) / len(tile) for i in (0, 1)]


def towards(a, b, t):
    return [round(a[i] + t * (b[i] - a[i]), 12) for i in (0, 1)]


def degrees(a, b):
    return round(math.degrees(math.atan2(b[1] - a[1], b[0] - a[0])), 12)


def part(name, footprint, tile, pos, rot=0):
    return {"id": name, "footprint": footprint, "tile": tile, "pos": pos, "rot": rot}


def corner_led(name, tiles, tile, corner):
    c, at = centroid(tiles[tile]), tiles[tile][corner]
    return part(name, LED, tile, towards(c, at, LED_INSET), degrees(at, c))  # anode towards the centroid


def holder(tiles):
    c = centroid(tiles[0])
    return part("BT1", HOLDER, 0, towards(c, c, 0), degrees(c, tiles[0][0]))


def write(name, shape, parts, nets):
    design = {"version": 1, "name": name, **shape, "parts": parts,
              "nets": [{"name": n, "color": color} for n, color, _ in nets],
              "pads": [{"part": p.split(".")[0], "pad": p.split(".")[1], "net": n} for n, _, pads in nets for p in pads],
              "jointPins": []}
    Path(HERE, name + ".design.json").write_text(json.dumps(design, indent=1) + "\n")


def corner_leds(chitos, name, mesh):
    shape = {"mesh": mesh, "longestEdge": 70, "maxTiles": 12}
    tiles = flat_tiles(chitos, shape)
    leds = [corner_led(f"D{f}{k}", tiles, f, k) for f, tile in enumerate(tiles) for k in range(len(tile))]
    write(name, shape, [holder(tiles), *leds],
          [("PWR", "#d94f3d", ["BT1.1", *(d["id"] + ".2" for d in leds)]),
           ("GND", "#3d6bd9", ["BT1.2", *(d["id"] + ".1" for d in leds)])])


# battery, slide switch, resistor, then three LEDs side by side
def three_net(chitos):
    shape = {"mesh": TETRA, "longestEdge": 70, "maxTiles": 12}
    tiles = flat_tiles(chitos, shape)
    middle = [towards(centroid(t), centroid(t), 0) for t in tiles]
    parts = [holder(tiles), part("S1", SWITCH, 1, middle[1]), part("R1", RESISTOR, 2, middle[2]),
             corner_led("D1", tiles, 2, 0), corner_led("D2", tiles, 3, 0), corner_led("D3", tiles, 3, 1)]
    write("three_net", shape, parts,
          [("BAT", "#d94f3d", ["BT1.1", "S1.2"]), ("SW", "#e0a030", ["S1.1", "R1.1"]),
           ("LED", "#4fa860", ["R1.2", "D1.2", "D2.2", "D3.2"]),
           ("GND", "#3d6bd9", ["D1.1", "D2.1", "D3.1", "BT1.2"])])


# python3 make_designs.py path/to/chitos. Positions are flat-net coordinates: run it again if the unfolding changes
if __name__ == "__main__":
    corner_leds(sys.argv[1], "tetra", TETRA)
    corner_leds(sys.argv[1], "cube", CUBE)
    three_net(sys.argv[1])
