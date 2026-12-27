import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Design, DesignPart } from "../../../src/model/design.js";
import { fabFootprint } from "../../../src/model/fab-library.js";
import { fitsOnTile, placeComponents, tileAt } from "../../../src/model/placed-components.js";
import type { RouteResult, Tile, TileSet, Vec2 } from "../../../src/model/route-result.js";

const HOLDER = "Battery-Holder_Coin-Cell_CR2032_Linx_BAT-HLD-001";
/** Has two unnamed pads that hold it down */
const JST = "Header_JST_PH_1x02_P2mm_Vertical_SMD";

const read = <T>(name: string): T => JSON.parse(readFileSync(new URL(`../fixtures/${name}.json`, import.meta.url), "utf8")) as T;

function designOf(parts: DesignPart[], pads: Design["pads"] = []): Design {
  return {
    version: 1, name: "t", mesh: { vertices: [], faces: [] }, longestEdge: 70, maxTiles: 12, parts,
    nets: [{ name: "PWR", color: "#f00" }, { name: "GND", color: "#222" }], pads, jointPins: [],
  };
}

const led = (id: string, pos: Vec2, rot = 0, tile = 0): DesignPart => ({ id, footprint: "LED_1206", tile, pos, rot });

const tile = (id: number, flat: Vec2[]): Tile => ({
  id, sheet: 0, parent: -1, flat, plate: flat, folded: [], rotation: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], offset: [0, 0, 0],
  sides: flat.map(() => ({ kind: "boundary", partnerFace: -1, partnerSide: -1, gap: 0.8 })), hinge: null,
});

const SQUARE = tile(0, [[0, 0], [40, 0], [40, 40], [0, 40]]);
/** An L with its notch at the top right */
const ELL = tile(1, [[100, 0], [140, 0], [140, 10], [110, 10], [110, 40], [100, 40]]);

describe("placeComponents", () => {
  it.each(["tetra", "cube"])("puts pads where the router puts them on the %s", (shape) => {
    const routed = read<RouteResult>(`${shape}-result`).components;
    const pads = routed.flatMap((c) => c.pads.map((p) => ({ part: c.id, pad: p.name, net: p.net! })));
    const parts = routed.map((c) => ({
      id: c.id, footprint: c.footprint, tile: c.face, pos: c.pos, rot: (Math.atan2(c.axis[1], c.axis[0]) * 180) / Math.PI,
    }));
    const placed = placeComponents(designOf(parts, pads));
    expect(placed).toHaveLength(routed.length);
    routed.forEach((want, i) => {
      const got = placed[i]!;
      expect([got.id, got.footprint, got.face, got.pos]).toEqual([want.id, want.footprint, want.face, want.pos]);
      [0, 1].forEach((k) => {
        expect(got.axis[k]).toBeCloseTo(want.axis[k]!, 9);
        expect(got.body[k]).toBeCloseTo(want.body[k]!, 6);
      });
      expect(got.cell).toEqual(want.cell);
      for (const pad of want.pads) {
        const match = got.pads.find((p) => p.net === pad.net && Math.hypot(p.pos[0] - pad.pos[0], p.pos[1] - pad.pos[1]) < 1e-3);
        expect(match, `${want.id} ${pad.net}`).toMatchObject({ round: pad.round, side: pad.side });
        expect(match!.size[0]).toBeCloseTo(pad.size[0], 3);
        expect(match!.size[1]).toBeCloseTo(pad.size[1], 3);
      }
    });
  });

  it("puts every pad of one name on its net and leaves the rest open", () => {
    const [holder] = placeComponents(designOf([{ id: "BT1", footprint: HOLDER, tile: 0, pos: [0, 0], rot: 0 }], [{ part: "BT1", pad: "1", net: "PWR" }]));
    expect(holder!.pads.filter((p) => p.name === "1").map((p) => p.net)).toEqual(["PWR", "PWR"]);
    expect(holder!.pads.find((p) => p.name === "2")!.net).toBeNull();
  });

  it("places unnamed pads on no net", () => {
    const pads = [{ part: "J1", pad: "1", net: "PWR" }, { part: "J1", pad: "2", net: "GND" }];
    const [header] = placeComponents(designOf([{ ...led("J1", [0, 0]), footprint: JST }], pads));
    expect(header!.pads.map((p) => [p.name, p.net])).toEqual([["1", "PWR"], ["2", "GND"], ["", null], ["", null]]);
  });

  it("turns anticlockwise with y up", () => {
    const [part] = placeComponents(designOf([led("D1", [10, 20], 90)]));
    const anode = part!.pads.find((p) => p.name === "2")!;
    expect(anode.pos[0]).toBeCloseTo(10, 6);
    expect(anode.pos[1]).toBeCloseTo(21.7, 3);
  });

  it("centres the body on the courtyard, which some parts have off their origin", () => {
    const header = { ...led("J1", [50, 50], 90), footprint: "PinHeader_01x02_P2.54mm_Horizontal_SMD" };
    const [part] = placeComponents(designOf([header]));
    const { min, max } = fabFootprint(header.footprint)!.courtyard;
    expect((min[0] + max[0]) / 2).not.toBeCloseTo(0, 1);
    expect(part!.bodyCentre[0]).toBeCloseTo(50 - (min[1] + max[1]) / 2, 6);
    expect(part!.bodyCentre[1]).toBeCloseTo(50 + (min[0] + max[0]) / 2, 6);
  });

  it("leaves out a part the library does not have", () => {
    expect(placeComponents(designOf([{ ...led("X1", [0, 0]), footprint: "nope" }]))).toEqual([]);
  });
});

describe("tileAt", () => {
  const faces = [SQUARE, ELL];

  it("finds the tile under a point", () => {
    expect(tileAt(faces, [20, 20])).toBe(0);
    expect(tileAt(faces, [105, 35])).toBe(1);
    expect(tileAt(faces, [135, 5])).toBe(1);
  });

  it("is null beside the tiles and in the notch", () => {
    expect(tileAt(faces, [60, 20])).toBeNull();
    expect(tileAt(faces, [130, 30])).toBeNull();
    expect(tileAt([], [0, 0])).toBeNull();
  });

  it("gives back every tile's centre in a real net", () => {
    for (const face of read<TileSet>("tetra-tiles").faces) {
      const centre = [0, 1].map((k) => face.flat.reduce((s, p) => s + p[k]!, 0) / face.flat.length) as unknown as Vec2;
      expect(tileAt(read<TileSet>("tetra-tiles").faces, centre)).toBe(face.id);
    }
  });
});

describe("fitsOnTile", () => {
  const faces = [SQUARE, ELL];
  const fit = (part: DesignPart, others: DesignPart[] = []) => fitsOnTile(designOf([...others]), faces, part);

  it("accepts a part inside and one that touches the edge", () => {
    expect(fit(led("D1", [20, 20]))).toEqual({ ok: true });
    // the pads end 2.4 mm from the middle, the courtyard at 2.6
    expect(fit(led("D1", [2.4, 20]))).toEqual({ ok: true });
  });

  it("rejects a part over the edge, on another tile or on no tile", () => {
    const off = { ok: false, reason: "off the tile" };
    expect(fit(led("D1", [2, 20]))).toEqual(off);
    expect(fit(led("D1", [2, 20], 90))).toEqual({ ok: true });
    expect(fit(led("D1", [105, 5]))).toEqual(off);
    expect(fit({ ...led("D1", [5, 5]), tile: 9 })).toEqual({ ok: false, reason: "there is no tile 9" });
  });

  it("rejects a part whose corners are on the tile but whose middle crosses a notch", () => {
    // the inner corner of the L pokes into its long side
    expect(fit({ ...led("D1", [109.7, 9.7], -45), tile: 1 }).ok).toBe(false);
    expect(fit({ ...led("D1", [106, 6], -45), tile: 1 })).toEqual({ ok: true });
  });

  it("names the part it overlaps, but not itself", () => {
    const placed = [led("D3", [20, 20]), led("D4", [20, 30])];
    expect(fit(led("D1", [23, 21]), placed)).toEqual({ ok: false, reason: "overlaps D3" });
    expect(fit(led("D1", [20, 25]), placed)).toEqual({ ok: true });
    expect(fit(led("D3", [21, 21]), placed)).toEqual({ ok: true });
  });

  it("keeps parts off the coin cell where it overhangs the holder", () => {
    const holder: DesignPart = { id: "BT1", footprint: HOLDER, tile: 0, pos: [20, 20], rot: 0 };
    // the holder ends 8 mm from its centre, the cell at 10 mm
    expect(fit(led("D1", [20, 30.2]), [holder])).toEqual({ ok: false, reason: "overlaps BT1" });
    expect(fit(led("D1", [20, 31.2]), [holder])).toEqual({ ok: true });
  });

  it("uses the true outline of a part whose origin is at its pads", () => {
    // the pin header reaches 6.2 mm to one side of its origin and 1.6 mm to the other
    const header: DesignPart = { id: "J1", footprint: "PinHeader_01x02_P2.54mm_Horizontal_SMD", tile: 0, pos: [37, 20], rot: 0 };
    expect(fit(header)).toEqual({ ok: false, reason: "off the tile" });
    expect(fit({ ...header, rot: 180 })).toEqual({ ok: true });
  });

  it("counts unnamed pads that stick out of the courtyard", () => {
    const socket = "Conn_USB_microB_Socket_WurthElektronik_629105136821";
    const left = -fabFootprint(socket)!.courtyard.min[0];
    // they end 0.85 mm outside it
    const at = (x: number) => fit({ ...led("J1", [x, 20]), footprint: socket });
    expect(at(left + 0.8)).toEqual({ ok: false, reason: "off the tile" });
    expect(at(left + 0.9)).toEqual({ ok: true });
  });

  it("explains an unknown footprint", () => {
    expect(fit({ ...led("D1", [20, 20]), footprint: "nope" })).toEqual({ ok: false, reason: "there is no fab part called nope" });
  });
});
