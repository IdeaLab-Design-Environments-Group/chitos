import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fabOutlinesModule, OUTLINES_FILE } from "../../../scripts/fab-outlines.js";
import { COIN_CELL_HOLDER, FAB_NAMES, fabFootprint, wireable } from "../../../src/model/fab-library.js";
import { sParse } from "../../../src/model/kicad-parser.js";

const FAB = new URL("../../../footprints/fab/", import.meta.url);

type Item = ReturnType<typeof sParse>;

/** Copper pads straight from the file, y still down */
function padsInFile(name: string) {
  const items = sParse(readFileSync(new URL(`${name}.kicad_mod`, FAB), "utf8")) as Item[];
  const args = (item: Item[], key: string) => ((item.find((e) => Array.isArray(e) && e[0] === key) as Item[]) ?? []).slice(1);
  return items
    .filter((i): i is Item[] => Array.isArray(i) && i[0] === "pad" && i[2] !== "np_thru_hole")
    .filter((i) => args(i, "layers").some((l) => String(l).endsWith(".Cu")))
    .map((i) => {
      const [x, y, turn = 0] = args(i, "at").map(Number) as [number, number, number?];
      const [w, h] = args(i, "size").map(Number) as [number, number];
      return { name: String(i[1]), x, y, size: turn % 180 === 0 ? [w, h] : [h, w], round: i[3] === "circle", skewed: i[3] === "trapezoid", leg: i[2] === "thru_hole" };
    });
}

describe("fab library", () => {
  it("has every footprint file under its KiCad name", () => {
    const files = readdirSync(FAB).filter((f) => f.endsWith(".kicad_mod")).map((f) => f.replace(".kicad_mod", ""));
    expect([...FAB_NAMES].sort()).toEqual(files.sort());
    expect(fabFootprint("no such part")).toBeUndefined();
    expect(fabFootprint("toString")).toBeUndefined();
  });

  it("agrees with the pads in the .kicad_mod files, y up", () => {
    const key = (name: string, x: number, y: number) => `${name} ${x.toFixed(2)} ${y.toFixed(2)}`;
    for (const name of FAB_NAMES) {
      const pads = [...fabFootprint(name)!.pads].sort((a, b) => key(a.name, ...a.pos).localeCompare(key(b.name, ...b.pos)));
      const inFile = padsInFile(name).sort((a, b) => key(a.name, a.x, -a.y).localeCompare(key(b.name, b.x, -b.y)));
      expect(pads.map((p) => p.name), name).toEqual(inFile.map((p) => p.name));
      inFile.forEach((want, i) => {
        const pad = pads[i]!;
        const at = `${name} pad ${want.name}`;
        expect(pad.pos[0], at).toBeCloseTo(want.x, 3);
        expect(pad.pos[1], at).toBeCloseTo(-want.y, 3);
        expect(pad.round, at).toBe(want.round);
        if (want.leg) expect(pad.side, at).toBe("bottom");
        // a trapezoid is wider than its nominal size on one side
        if (want.skewed) return;
        expect(pad.size[0], at).toBeCloseTo(want.size[0]!, 3);
        expect(pad.size[1], at).toBeCloseTo(want.size[1]!, 3);
      });
    }
  });

  it("keeps unnamed pads, which hold the part down", () => {
    const names = (name: string) => fabFootprint(name)!.pads.map((p) => p.name);
    expect(names("Header_JST_PH_1x02_P2mm_Vertical_SMD")).toEqual(["1", "2", "", ""]);
    expect(names("LED_1206")).toEqual(["1", "2"]);
  });

  it("has up to date courtyards", () => {
    expect(readFileSync(OUTLINES_FILE, "utf8")).toBe(fabOutlinesModule());
  });

  it("draws a courtyard around the part where the file has none", () => {
    // pads end at 2.35 x 0.6 mm, the drawn body at 0.9 mm
    const { min, max } = fabFootprint("SOD-123")!.courtyard;
    const pads = fabFootprint("SOD-123")!.pads;
    const padEnd = Math.max(...pads.map((p) => p.pos[0] + p.size[0] / 2));
    expect(max[0]).toBeCloseTo(padEnd + 0.25, 3);
    expect(max[1] - min[1]).toBeGreaterThan(1.2);
  });

  it("solders pads under the part from below", () => {
    const sides = (name: string) => Object.fromEntries(fabFootprint(name)!.pads.map((p) => [p.name, p.side]));
    expect(sides(COIN_CELL_HOLDER)).toEqual({ 1: "top", 2: "bottom" });
    expect(sides("LED_1206")).toEqual({ 1: "top", 2: "top" });
    expect(sides("SOIC-8_3.9x4.9mm_P1.27mm_EP2.41x3.3mm")).toMatchObject({ 1: "top", 8: "top", 9: "bottom" });
    // test pads in the middle of the module, with castellated pads all round
    expect(sides("SeeedStudio_XIAO_RP2040")).toMatchObject({ 18: "bottom", 19: "bottom" });
    expect(sides("PinHeader_02x03_P2.54mm_Vertical_SMD")).toMatchObject({ 1: "top", 6: "top" });
  });
});

describe("wireable", () => {
  it.each(["LED_1206", "R_1206", "Battery-Holder_Coin-Cell_CR2032_Linx_BAT-HLD-001", "PinHeader_01x04_P2.54mm_Horizontal_SMD", "Header_JST_PH_1x02_P2mm_Vertical_SMD"])("accepts %s", (name) => {
    expect(wireable(name)).toEqual({ ok: true });
  });

  it("names the pads that are too close and by how much", () => {
    expect(wireable("SOT-23-5")).toEqual({ ok: false, reason: "pads 1 and 2 are 0.95 mm apart, too close for 1.57 mm cables" });
    expect(wireable("SOIC-8_3.9x4.9mm_P1.27mm")).toEqual({ ok: true });
  });

  it("allows close pads of one name and rejects an unknown part", () => {
    expect(wireable("Conn_USB_A_Plain").ok).toBe(true);
    expect(wireable("nothing").ok).toBe(false);
  });
});
