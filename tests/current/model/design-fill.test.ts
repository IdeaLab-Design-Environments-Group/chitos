import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { addNet, addPart, newDesign, recolourNet, removeNet } from "../../../src/model/design-commands.js";
import { quickFill } from "../../../src/model/design-fill.js";
import { COIN_CELL_HOLDER } from "../../../src/model/fab-library.js";
import { fitsOnTile, placeComponents } from "../../../src/model/placed-components.js";
import type { ComponentPad, RouteResult, Tile, TileSet, Vec2 } from "../../../src/model/route-result.js";

const read = <T>(name: string): T => JSON.parse(readFileSync(new URL(`../fixtures/${name}.json`, import.meta.url), "utf8")) as T;
const empty = newDesign("t", { vertices: [[0, 0, 0], [1, 0, 0], [0, 1, 0]], faces: [[0, 1, 2]] });
const tile = (id: number, flat: Vec2[]) => ({ id, flat }) as unknown as Tile;
const square = (id: number, x: number, side: number) => tile(id, [[x, 0], [x + side, 0], [x + side, side], [x, side]]);

const wired = (pads: readonly ComponentPad[]) => pads.filter((p) => p.net !== null);

describe("quickFill", () => {
  it.each(["tetra", "cube"])("gives the %s the router's own circuit", (shape) => {
    const want = read<RouteResult>(`${shape}-result`).components;
    const { design, notes } = quickFill(empty, read<TileSet>(`${shape}-tiles`).faces);
    const got = placeComponents(design);
    expect(notes).toEqual([]);
    expect(got.map((c) => [c.footprint, c.face])).toEqual(want.map((c) => [c.footprint, c.face]));
    expect(design.jointPins).toEqual([]);
    want.forEach((w, i) => {
      const g = got[i]!;
      expect(Math.hypot(g.pos[0] - w.pos[0], g.pos[1] - w.pos[1]), w.id).toBeLessThan(1e-9);
      expect(Math.hypot(g.axis[0] - w.axis[0], g.axis[1] - w.axis[1]), w.id).toBeLessThan(1e-9);
      for (const pad of w.pads) {
        const match = wired(g.pads).find((p) => Math.hypot(p.pos[0] - pad.pos[0], p.pos[1] - pad.pos[1]) < 1e-3);
        expect(match?.net, `${w.id} at ${pad.pos}`).toBe(pad.net);
      }
    });
  });

  it("puts the LED's anode, pad 2, on PWR and nearer the middle", () => {
    const [, led] = placeComponents(quickFill(empty, [square(0, 0, 70)]).design);
    const [anode, cathode] = ["2", "1"].map((name) => led!.pads.find((p) => p.name === name)!);
    expect([anode!.net, cathode!.net]).toEqual(["PWR", "GND"]);
    const fromMiddle = (p: ComponentPad) => Math.hypot(p.pos[0] - 35, p.pos[1] - 35);
    expect(fromMiddle(anode!)).toBeLessThan(fromMiddle(cathode!));
  });

  const holderTile = (faces: Tile[]) => quickFill(empty, faces).design.parts.find((p) => p.footprint === COIN_CELL_HOLDER)?.tile;

  it("puts the holder on the largest tile, where it leaves connectors the most room", () => {
    expect(holderTile([square(0, 0, 40), square(1, 50, 70), square(2, 130, 60)])).toBe(1);
  });

  it("puts the holder on the first of tiles that differ by rounding only", () => {
    expect(holderTile([square(0, 0, 70), square(1, 80, 70 + 1e-9), square(2, 160, 70 + 2e-9)])).toBe(0);
  });

  it("turns the holder along a long narrow tile", () => {
    const { design } = quickFill(empty, [tile(0, [[0, 0], [90, 0], [90, 21], [0, 21]])]);
    expect(design.parts[0]).toMatchObject({ id: "BT1", tile: 0, rot: 0 });
  });

  it("skips corners with no room and says so", () => {
    const faces = [square(0, 0, 70), square(1, 80, 5), tile(2, [[100, 0], [140, 0], [140, 12], [112, 12], [112, 40], [100, 40]])];
    const { design, notes } = quickFill(empty, faces);
    expect(design.parts.filter((p) => p.tile === 1)).toEqual([]);
    for (const part of design.parts) expect(fitsOnTile(design, faces, part), part.id).toEqual({ ok: true });
    const skipped = 4 + 4 + 6 - design.parts.filter((p) => p.id.startsWith("D")).length;
    expect(skipped).toBeGreaterThan(4);
    expect(notes).toEqual([`${skipped} corners have no room for an LED`]);
  });

  it("still places LEDs when no tile takes the holder", () => {
    const { design, notes } = quickFill(empty, [square(0, 0, 20)]);
    expect(design.parts.every((p) => p.footprint === "LED_1206")).toBe(true);
    expect(design.parts).toHaveLength(4);
    expect(notes).toEqual(["no tile has room for the coin-cell holder"]);
  });

  it("replaces the parts, keeps other nets and adds missing supply nets", () => {
    const old = addNet(addPart(recolourNet(removeNet(empty, "GND"), "PWR", "#123456"), { footprint: "R_1206", tile: 0, pos: [35, 35], rot: 0 }), "SIG");
    const { design } = quickFill(old, [square(0, 0, 70)]);
    expect(design.parts.some((p) => p.footprint === "R_1206")).toBe(false);
    expect(design.nets.map((n) => n.name)).toEqual(["PWR", "SIG", "GND"]);
    expect(design.nets[0]!.color).toBe("#123456");
  });
});
