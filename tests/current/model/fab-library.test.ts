import { readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { COIN_CELL_HOLDER, FAB_NAMES, fabFootprint, wireable } from "../../../src/model/fab-library.js";

// core/tests/part_table_test.cpp checks the table itself against the files
describe("fab library", () => {
  it("has every footprint file under its KiCad name", () => {
    const files = readdirSync(new URL("../../../core/footprints/fab/", import.meta.url)).filter((f) => f.endsWith(".kicad_mod")).map((f) => f.replace(".kicad_mod", ""));
    expect([...FAB_NAMES].sort()).toEqual(files.sort());
    expect(fabFootprint("no such part")).toBeUndefined();
    expect(fabFootprint("toString")).toBeUndefined();
  });

  it("keeps unnamed pads, which hold the part down", () => {
    const names = (name: string) => fabFootprint(name)!.pads.map((p) => p.name).sort();
    expect(names("Header_JST_PH_1x02_P2mm_Vertical_SMD")).toEqual(["", "", "1", "2"]);
    expect(names("LED_1206")).toEqual(["1", "2"]);
  });

  it("leaves room between a part's body and its courtyard", () => {
    const { body, courtyard } = fabFootprint("SOD-123")!;
    for (const k of [0, 1] as const) {
      expect(body.min[k] - courtyard.min[k]).toBeCloseTo(0.25, 3);
      expect(courtyard.max[k] - body.max[k]).toBeCloseTo(0.25, 3);
    }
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

  it("knows the coin cell its holder takes", () => {
    expect(fabFootprint(COIN_CELL_HOLDER)!.cell).toBe(10);
    expect(fabFootprint("LED_1206")!.cell).toBeUndefined();
  });
});

describe("wireable", () => {
  it.each(["LED_1206", "R_1206", COIN_CELL_HOLDER, "PinHeader_01x04_P2.54mm_Horizontal_SMD", "Conn_USB_A_Plain"])("accepts %s", (name) => {
    expect(wireable(name)).toEqual({ ok: true });
  });

  it("says why not", () => {
    expect(wireable("SOT-23-5")).toEqual({ ok: false, reason: "pads 3 and 2 are 0.95 mm apart, too close for 1.57 mm cables" });
    expect(wireable("nothing")).toEqual({ ok: false, reason: "there is no fab part called nothing" });
  });
});
