import { describe, expect, it } from "vitest";
import { cableListCsv, cutLength, END_ALLOWANCE, partsListCsv } from "../../src/fabrication/export-lists.js";
import type { NetScene } from "../../src/design/net-scene.js";
import { jointScene } from "../fixtures/joint-scene.js";
import { mixedRouted, mixedUnrouted } from "../fixtures/mixed-scene.js";
import { routedScene } from "../fixtures/net-dom.js";

/** RFC 4180 */
function readCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [[]];
  for (const [, quoted, plain, end] of text.matchAll(/(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r\n|$)/g)) {
    rows[rows.length - 1]!.push(quoted === undefined ? plain! : quoted.replace(/""/g, '"'));
    if (end === "\r\n") rows.push([]);
    if (end === "") break;
  }
  const [head, ...body] = rows.filter((r) => r.length > 1);
  expect(body.every((r) => r.length === head!.length)).toBe(true);
  return body.map((r) => Object.fromEntries(r.map((v, i) => [head![i]!, v])));
}
const parts = (scene: NetScene) => readCsv(partsListCsv({ scene }));
const cables = (scene: NetScene) => readCsv(cableListCsv({ scene }));

describe("partsListCsv", () => {
  it("counts parts by footprint and names them", () => {
    const rows = parts(routedScene("tetra")).filter((r) => r.Kind === "part");
    const led = rows.find((r) => r.Item === "LED_1206")!;
    expect(led.Quantity).toBe("12");
    expect(led["Used for"]).toBe("D00, D01, D02, D10, D11, D12, D20, D21, D22, D30, D31, D32");
    expect(rows.find((r) => r.Item!.startsWith("Battery-Holder"))!["Used for"]).toBe("BT1");
    expect(rows.find((r) => r.Item === "CR2032 coin cell")!.Quantity).toBe("1");
  });

  it.each([
    [2, "MPM-VB0-102-2R08-A00", "MPF-VB0-102-2P08-A00"],
    [3, "MPM-VB0-103-2R09-A00", "MPF-VB0-103-2P09-A00"],
    [4, "MPM-VB0-104-2R10-A00", "MPF-VB0-104-2P10-A00"],
    [5, "MPM-VB0-105-2R11-A00", "MPF-VB0-105-2P11-A00"],
  ])("orders a %i pin connector by its EDAC numbers", (pins, male, female) => {
    const rows = parts(jointScene(Math.PI / 2, pins)).filter((r) => r.Kind === "connector");
    expect(rows.map((r) => [r.Item, r.Quantity, r["Used for"]])).toEqual([[male, "1", "hinge 1"], [female, "1", "hinge 1"]]);
  });

  it("orders only the connectors in use", () => {
    const scene = routedScene("tetra");
    const used = scene.result!.pogoConnectors.filter((c) => c.used).length;
    expect(used).toBeLessThan(scene.result!.pogoConnectors.length);
    const rows = parts(scene).filter((r) => r.Kind === "connector");
    expect(rows.map((r) => r.Quantity)).toEqual([String(used), String(used)]);
    expect(rows[0]!["Used for"]!.split(", ")).toHaveLength(used);
  });

  it("adds up the cable each net needs, cut lengths included", () => {
    const rows = parts(mixedRouted).filter((r) => r.Kind === "cable");
    expect(rows.map((r) => r["Used for"])).toEqual(["SIG", "BUS"]);
    const [sig] = mixedRouted.result!.threading;
    expect(Number(rows[0]!.Quantity)).toBe(cutLength(sig!.cables[0]!, mixedRouted.result!.params));
    expect(rows[0]!.Unit).toBe("mm");
    expect(rows[0]!.Item).toMatch(/22 AWG/);
  });

  it("lists just the parts before routing", () => {
    const rows = parts(mixedUnrouted);
    expect(rows.map((r) => r.Kind)).toEqual(["part", "part", "part"]);
  });
});

describe("cutLength", () => {
  it("adds both ends and the way through each hole", () => {
    const [cable] = mixedRouted.result!.threading[0]!.cables;
    // two passes, each through a 1.5 mm tile and a 1.57 mm cable
    expect(cutLength(cable!, mixedRouted.result!.params)).toBe(Math.ceil(cable!.length + 2 * 3.07 + 2 * END_ALLOWANCE));
  });
});

describe("cableListCsv", () => {
  it("gives each cable a row with its ends, lengths and steps", () => {
    const rows = cables(mixedRouted);
    expect(rows).toHaveLength(2);
    const [sig] = rows;
    expect(sig).toMatchObject({ Cable: "SIG 1", Net: "SIG", From: "R1 SIG pad", To: "U1 SIG pad", Colour: "#16a34a", Tile: "0", Holes: "0, 1" });
    expect(Number(sig!["Routed length mm"])).toBeCloseTo(mixedRouted.result!.threading[0]!.cables[0]!.length, 1);
    expect(Number(sig!["Cut length mm"])).toBeGreaterThan(Number(sig!["Routed length mm"]) + 2 * END_ALLOWANCE);
    expect(sig!.Steps).toMatch(/^1\. Solder to R1 SIG pad; 2\. Lay on top to hole 0, [\d.]+ mm; 3\. Pull through hole 0 to the underside;/);
  });

  it("numbers the cables within each net, in threading order", () => {
    const scene = routedScene("tetra");
    const rows = cables(scene);
    expect(rows).toHaveLength(scene.result!.threading.reduce((n, t) => n + t.cables.length, 0));
    expect(rows.slice(0, 2).map((r) => r.Cable)).toEqual(["PWR 1", "PWR 2"]);
    expect(rows.find((r) => r.Net === "GND")!.Cable).toBe("GND 1");
  });

  it("quotes names and keeps a spreadsheet from running them", () => {
    const { result, ...rest } = mixedRouted;
    const scene: NetScene = {
      ...rest, components: [{ ...rest.components[0]!, id: '=1+2, "x"' }],
      result: { ...result!, threading: [{ ...result!.threading[0]!, net: "+3V3" }] },
    };
    expect(parts(scene)[0]!["Used for"]).toBe(`'=1+2, "x"`);
    expect(cables(scene)[0]!.Net).toBe("'+3V3");
  });
});
