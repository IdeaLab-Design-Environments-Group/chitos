import { describe, expect, it } from "vitest";
import { AppError } from "../../../src/core/errors.js";
import {
  addNet, addPart, assignPad, clearPad, movePart, newDesign, nextPartId, recolourNet, refitParts, removeNet, removePart,
  renameNet, rotatePart, setJointPins, setLongestEdge, setMaxTiles, withPattern,
} from "../../../src/model/design-commands.js";
import type { Design } from "../../../src/model/design.js";
import type { Tile, TileSet, Vec2 } from "../../../src/model/route-result.js";

const mesh = { vertices: [[0, 0, 0], [1, 0, 0], [0, 1, 0]] as const, faces: [[0, 1, 2]] };

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object") Object.values(value).forEach(deepFreeze);
  return Object.freeze(value);
}

/** Two LEDs and a resistor, frozen so a command that mutates throws */
function sample(): Design {
  let d = newDesign("lamp", mesh);
  for (const footprint of ["LED_1206", "LED_1206", "R_1206"]) d = addPart(d, { footprint, tile: 0, pos: [1, 2], rot: 0 });
  d = assignPad(d, "D1", "2", "PWR");
  d = assignPad(d, "D1", "1", "GND");
  return deepFreeze(assignPad(d, "R1", "1", "PWR"));
}

const ids = (d: Design) => d.parts.map((p) => p.id);

describe("newDesign", () => {
  it("starts empty with the two supply nets", () => {
    const d = newDesign("lamp", mesh);
    expect(d).toMatchObject({ version: 1, name: "lamp", longestEdge: 70, maxTiles: 12, parts: [], pads: [], jointPins: [] });
    expect(d.nets.map((n) => n.name)).toEqual(["PWR", "GND"]);
    expect(d.mesh).toBe(mesh);
  });
});

describe("parts", () => {
  it("numbers ids by kind and fills gaps", () => {
    const d = sample();
    expect(ids(d)).toEqual(["D1", "D2", "R1"]);
    expect(nextPartId(removePart(d, "D1").parts, "LED_0603")).toBe("D1");
    expect(nextPartId(d.parts, "LED_1206")).toBe("D3");
  });

  it.each([
    ["Battery-Holder_Coin-Cell_CR2032_Linx_BAT-HLD-001", "BT1"], ["Diode_Schottky_SOD123", "D1"], ["C_1206", "C1"],
    ["CP_Elec_47uF_Panasonic_EEE-FN1H470XL", "C1"], ["L_1210", "L1"], ["Button_Omron_B3SN_6.0x6.0mm", "SW1"],
    ["Switch_Slide_Top_CnK_JS102011JCQN_8.5x3.5mm", "SW1"], ["PinHeader_01x02_P2.54mm_Horizontal_SMD", "J1"],
    ["Header_JST_PH_1x02_P2mm_Vertical_SMD", "J1"], ["Q_1206", "Q1"], ["Crystal_NX5032GA-20", "Y1"],
    ["Potentiometer_TT_Model-23_4.5x5.0x3.0mm", "RV1"], ["Jumper_1206", "JP1"], ["SOIC-8_3.9x4.9mm_P1.27mm", "U1"],
    ["LevelShifter_Texas_TXB0104DR_SOIC-14", "U1"], ["RaspberryPi_PicoW_Combined", "U1"],
  ])("calls the first %s %s", (footprint, id) => {
    expect(nextPartId([], footprint)).toBe(id);
  });

  it("moves a part, also to another tile", () => {
    const d = movePart(sample(), "D2", 3, [50, 60]);
    expect(d.parts[1]).toEqual({ id: "D2", footprint: "LED_1206", tile: 3, pos: [50, 60], rot: 0 });
    expect(d.parts[0]).toEqual(sample().parts[0]);
  });

  it("rotates a part and keeps the angle in one turn", () => {
    const rotOf = (d: Design) => d.parts[0]!.rot;
    expect(rotOf(rotatePart(sample(), "D1"))).toBe(90);
    expect(rotOf(rotatePart(sample(), "D1", -90))).toBe(270);
    expect(rotOf(rotatePart(rotatePart(sample(), "D1", 270), "D1", 90))).toBe(0);
  });

  it("removes a part with its pads", () => {
    const d = removePart(sample(), "D1");
    expect(ids(d)).toEqual(["D2", "R1"]);
    expect(d.pads).toEqual([{ part: "R1", pad: "1", net: "PWR" }]);
  });
});

describe("nets", () => {
  it("adds nets with free names and colours", () => {
    const d = addNet(addNet(sample()));
    expect(d.nets.map((n) => n.name)).toEqual(["PWR", "GND", "N1", "N2"]);
    expect(new Set(d.nets.map((n) => n.color)).size).toBe(4);
    expect(addNet(d, "SIG").nets.at(-1)!.name).toBe("SIG");
  });

  it("renames a net with its pads", () => {
    const d = renameNet(sample(), "PWR", " 3V ");
    expect(d.nets.map((n) => n.name)).toEqual(["3V", "GND"]);
    expect(d.pads.map((p) => p.net)).toEqual(["3V", "GND", "3V"]);
    expect(renameNet(sample(), "PWR", "PWR")).toEqual(sample());
  });

  it("refuses an empty or taken name", () => {
    expect(() => renameNet(sample(), "PWR", "GND")).toThrow(AppError);
    expect(() => renameNet(sample(), "PWR", "GND")).toThrow('there is already a net called "GND"');
    expect(() => renameNet(sample(), "PWR", "  ")).toThrow(/needs a name/);
    expect(() => addNet(sample(), "GND")).toThrow(/already/);
  });

  it("recolours a net", () => {
    expect(recolourNet(sample(), "GND", "#00ff00").nets[1]).toEqual({ name: "GND", color: "#00ff00" });
  });

  it("removes a net and frees its pads", () => {
    const d = removeNet(sample(), "PWR");
    expect(d.nets.map((n) => n.name)).toEqual(["GND"]);
    expect(d.pads).toEqual([{ part: "D1", pad: "1", net: "GND" }]);
  });

  it("moves a pad between nets and clears it", () => {
    const moved = assignPad(sample(), "D1", "2", "GND");
    expect(moved.pads.filter((p) => p.part === "D1" && p.pad === "2")).toEqual([{ part: "D1", pad: "2", net: "GND" }]);
    expect(clearPad(moved, "D1", "2").pads).toHaveLength(2);
  });

  it("keeps pads without a name off every net", () => {
    expect(() => assignPad(sample(), "D1", "", "GND")).toThrow(/without a name/);
  });
});

describe("joint pins, size and tiles", () => {
  it("leaves earlier joints automatic", () => {
    const d = setJointPins(sample(), 2, 4);
    expect(d.jointPins).toEqual([null, null, 4]);
    expect(setJointPins(d, 0, 5).jointPins).toEqual([5, null, 4]);
  });

  it("makes a joint automatic again", () => {
    const d = setJointPins(setJointPins(sample(), 2, 4), 0, 5);
    expect(setJointPins(d, 0, null).jointPins).toEqual([null, null, 4]);
    expect(setJointPins(d, 2, null).jointPins).toEqual([5]);
    expect(setJointPins(setJointPins(d, 0, null), 2, null).jointPins).toEqual([]);
    expect(setJointPins(d, 7, null).jointPins).toEqual(d.jointPins);
  });

  it("refuses values the schema does not allow", () => {
    for (const pins of [1, 6, 2.5]) expect(() => setJointPins(sample(), 0, pins)).toThrow(/2 to 5/);
    for (const mm of [0, -1, NaN, Infinity]) expect(() => setLongestEdge(sample(), mm)).toThrow(/more than 0/);
    for (const n of [0, 1.5]) expect(() => setMaxTiles(sample(), n)).toThrow(/whole number/);
  });

  it("sets size and tile limit", () => {
    expect(setLongestEdge(sample(), 90).longestEdge).toBe(90);
    expect(setMaxTiles(sample(), 20).maxTiles).toBe(20);
  });

  it("stores the pattern of its tiles, and drops it when size or tile limit change", () => {
    const polygon = { flat: [[0, 0], [1, 0], [0, 1]], folded: [[0, 0, 0], [1, 0, 0], [0, 1, 0]] } as const;
    const tiles = { version: 1, faces: [{ ...polygon, id: 0, sheet: 0, parent: -1 }], joints: [], notes: [] } as unknown as TileSet;
    const design = deepFreeze(withPattern(sample(), tiles));
    expect(design).toEqual({ ...sample(), pattern: [polygon] });
    expect(setLongestEdge(design, 90)).toEqual({ ...sample(), longestEdge: 90 });
    expect("pattern" in setMaxTiles(design, 20)).toBe(false);
  });
});

describe("refitParts", () => {
  const tile = (id: number, flat: Vec2[]) => ({ id, flat }) as unknown as Tile;
  const before = [tile(0, [[0, 0], [10, 0], [10, 10], [0, 10]]), tile(1, [[20, 0], [30, 0], [20, 10]])];

  it("keeps parts at the same place on tiles that were scaled, moved and turned", () => {
    const d = addPart(addPart(newDesign("a", mesh), { footprint: "LED_1206", tile: 0, pos: [5, 2], rot: 10 }), { footprint: "R_1206", tile: 1, pos: [22, 1], rot: 0 });
    // tile 0 twice as large, tile 1 also turned by 90 degrees about its corner at (50, 0)
    const after = [tile(0, [[0, 0], [20, 0], [20, 20], [0, 20]]), tile(1, [[50, 0], [50, 20], [30, 0]])];
    const [led, resistor] = refitParts(d, before, after).parts;
    expect(led).toMatchObject({ pos: [10, 4], rot: 10 });
    expect(resistor!.pos[0]).toBeCloseTo(48);
    expect(resistor!.pos[1]).toBeCloseTo(4);
    expect(resistor!.rot).toBeCloseTo(90);
  });

  it("forgets joint pins only when the number of tiles changes", () => {
    const d = setJointPins(newDesign("a", mesh), 0, 4);
    expect(refitParts(d, before, before).jointPins).toEqual([4]);
    expect(refitParts(d, before, [before[0]!]).jointPins).toEqual([]);
  });

  it("removes parts, with their pads, whose tile is gone or has another shape", () => {
    let d = addPart(addPart(newDesign("a", mesh), { footprint: "LED_1206", tile: 0, pos: [5, 5], rot: 0 }), { footprint: "R_1206", tile: 1, pos: [22, 1], rot: 0 });
    d = assignPad(assignPad(d, "D1", "1", "GND"), "R1", "1", "PWR");
    const kept = refitParts(d, before, [before[0]!]);
    expect(ids(kept)).toEqual(["D1"]);
    expect(kept.pads).toEqual([{ part: "D1", pad: "1", net: "GND" }]);
    expect(ids(refitParts(d, before, [tile(0, [[0, 0], [10, 0], [10, 5], [0, 5]]), before[1]!]))).toEqual(["R1"]);
  });
});
