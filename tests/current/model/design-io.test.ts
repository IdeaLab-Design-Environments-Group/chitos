import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { describe, expect, it } from "vitest";
import { AppError } from "../../../src/core/errors.js";
import { addPart, assignPad, newDesign, setJointPins } from "../../../src/model/design-commands.js";
import { clearDraft, type DraftStorage, loadDraft, parseDesign, saveDraft, serializeDesign } from "../../../src/model/design-io.js";
import type { Design } from "../../../src/model/design.js";

const mesh = { vertices: [[0, 0, 0], [1.5, 0, 0], [0, 1, -2e-7]], faces: [[0, 1, 2]] } as const;

function sample(): Design {
  const part = { footprint: "LED_1206", tile: 0, pos: [12.25, -3], rot: 90 } as const;
  const design = assignPad(addPart(newDesign("lamp", mesh), part), "D1", "2", "PWR");
  const pattern = [{ flat: [[0, 0], [1, 0], [0, 1]], folded: [[0, 0, 0], [1, 0, 0], [0, 1, 0]] }] as const;
  return { ...setJointPins(design, 1, 3), pattern, params: { wHole: 9 } };
}

type Json = Record<string, any>;

/** The sample as JSON with one thing changed */
function broken(change: (json: Json) => void): string {
  const json = JSON.parse(serializeDesign(sample())) as Json;
  change(json);
  return JSON.stringify(json);
}

const SCHEMA_ERRORS: [string, (d: Json) => void, string][] = [
  ["missing field", (d) => delete d.maxTiles, "maxTiles is missing"],
  ["unknown field", (d) => (d.extra = 1), 'unknown field "extra"'],
  ["unknown part field", (d) => (d.parts[0].flip = true), 'parts[0] has an unknown field "flip"'],
  ["wrong name", (d) => (d.name = 5), "name must be text"],
  ["short vertex", (d) => (d.mesh.vertices[1] = [1, 2]), "mesh.vertices[1] must be 3 numbers"],
  ["too few vertices", (d) => (d.mesh.vertices = [[0, 0, 0]]), "mesh.vertices must have at least 3 entries"],
  ["no faces", (d) => (d.mesh.faces = []), "mesh.faces must have at least 1 entry"],
  ["two-cornered face", (d) => (d.mesh.faces[0] = [0, 1]), "mesh.faces[0] must have at least 3 entries"],
  ["fractional index", (d) => (d.mesh.faces[0] = [0, 1, 1.5]), "mesh.faces[0][2] must be a whole number from 0"],
  ["zero size", (d) => (d.longestEdge = 0), "longestEdge must be more than 0"],
  ["no tiles", (d) => (d.maxTiles = 0), "maxTiles must be a whole number from 1"],
  ["parts not a list", (d) => (d.parts = {}), "parts must be a list"],
  ["empty id", (d) => (d.parts[0].id = ""), "parts[0].id must not be empty"],
  ["text position", (d) => (d.parts[0].pos = ["1", 2]), "parts[0].pos must be 2 numbers"],
  ["text rotation", (d) => (d.parts[0].rot = "90"), "parts[0].rot must be a number"],
  ["negative tile", (d) => (d.parts[0].tile = -1), "parts[0].tile must be a whole number from 0"],
  ["null net", (d) => (d.nets[1] = null), "nets[1] must be an object"],
  ["six pins", (d) => (d.jointPins = [2, 6]), "jointPins[1] must be a whole number from 2 to 5"],
  ["zero pins", (d) => (d.jointPins = [null, 0]), "jointPins[1] must be a whole number from 2 to 5"],
  ["empty pattern", (d) => (d.pattern = []), "pattern must have at least 1 entry"],
  ["two-cornered tile", (d) => (d.pattern[0].flat = [[0, 0], [1, 0]]), "pattern[0].flat must have at least 3 entries"],
  ["flat fold", (d) => (d.pattern[0].folded[2] = [0, 1]), "pattern[0].folded[2] must be 3 numbers"],
  ["tile without fold", (d) => delete d.pattern[0].folded, "pattern[0].folded is missing"],
  ["text param", (d) => (d.params.wHole = "9"), "params.wHole must be a number"],
];

const REFERENCE_ERRORS: [string, (d: Json) => void, string][] = [
  ["face index past the end", (d) => (d.mesh.faces[0] = [0, 1, 7]), "mesh.faces[0] uses vertex 7 but there are 3"],
  ["tile with more corners flat than folded", (d) => d.pattern[0].flat.push([0, 0.5]), "pattern[0] has 4 corners flat and 3 folded"],
  ["repeated part id", (d) => d.parts.push(d.parts[0]), 'parts[1].id "D1" is used twice'],
  ["repeated net", (d) => d.nets.push(d.nets[0]), 'nets[2].name "PWR" is used twice'],
  ["unknown footprint", (d) => (d.parts[0].footprint = "LED_9999"), 'parts[0].footprint "LED_9999" is not in the fab library'],
  ["pad of no part", (d) => (d.pads[0].part = "D7"), 'pads[0].part "D7" is not in the design'],
  ["pad on no net", (d) => (d.pads[0].net = "VCC"), 'pads[0].net "VCC" is not in the design'],
  ["pad the part lacks", (d) => (d.pads[0].pad = "3"), 'pads[0].pad "3" is not a pad of LED_1206'],
  ["unnamed pad", (d) => ((d.parts[0].footprint = "Header_JST_PH_1x02_P2mm_Vertical_SMD"), (d.pads[0].pad = "")), "pads[0].pad must not be empty"],
  ["pad on two nets", (d) => d.pads.push({ part: "D1", pad: "2", net: "GND" }), "pads[1] puts pad 2 of D1 on a second net"],
];

describe("design files", () => {
  const matchesSchema = new Ajv({ strict: false }).compile(
    JSON.parse(readFileSync(new URL("../../../schema/design.schema.json", import.meta.url), "utf8")) as object);

  it("come back as they were saved and match the schema", () => {
    expect(parseDesign(serializeDesign(sample()))).toEqual(sample());
    expect(matchesSchema(JSON.parse(serializeDesign(sample())))).toBe(true);
    const { params: _, pattern: _made, ...plain } = sample();
    expect(parseDesign(serializeDesign(plain))).toEqual(plain);
  });

  it("keep numbers and automatic joints", () => {
    for (const jointPins of [[], [2, 5], [null, null, 4]]) {
      const design = { ...sample(), jointPins };
      expect(parseDesign(serializeDesign(design))).toEqual(design);
      expect(matchesSchema(JSON.parse(serializeDesign(design)))).toBe(true);
    }
  });

  it.each(SCHEMA_ERRORS)("with a %s are refused, as by the schema", (_, change, message) => {
    const text = broken(change);
    expect(matchesSchema(JSON.parse(text))).toBe(false);
    expect(() => parseDesign(text)).toThrow(AppError);
    expect(() => parseDesign(text)).toThrow(message);
  });

  it.each(REFERENCE_ERRORS)("with a %s are refused", (_, change, message) => {
    expect(() => parseDesign(broken(change))).toThrow(message);
  });

  it("from another version or program are refused", () => {
    expect(() => parseDesign(broken((d) => (d.version = 2)))).toThrow(/version 2.*newer.*reads version 1/);
    expect(() => parseDesign(broken((d) => delete d.version))).toThrow(/not a chitos design/);
    expect(() => parseDesign("[]")).toThrow(/not a chitos design/);
    expect(() => parseDesign("{ nope")).toThrow(/not JSON/);
  });
});

describe("draft", () => {
  function memory(limit = Infinity): DraftStorage & { items: Map<string, string> } {
    const items = new Map<string, string>();
    return {
      items,
      getItem: (k) => items.get(k) ?? null,
      setItem: (k, v) => {
        if (v.length > limit) throw new DOMException("full", "QuotaExceededError");
        items.set(k, v);
      },
      removeItem: (k) => void items.delete(k),
    };
  }

  it("is kept until cleared", () => {
    const storage = memory();
    expect(loadDraft(storage)).toBeNull();
    saveDraft(storage, sample());
    expect(loadDraft(storage)).toEqual(sample());
    clearDraft(storage);
    expect(loadDraft(storage)).toBeNull();
  });

  it("says so when the browser has no room, and keeps the last one", () => {
    const storage = memory(serializeDesign(sample()).length);
    saveDraft(storage, sample());
    const bigger = { ...sample(), name: "a longer name than before" };
    expect(() => saveDraft(storage, bigger)).toThrow(/too large to autosave.*save it to a file/);
    expect(loadDraft(storage)).toEqual(sample());
  });

  it("throws on a damaged one", () => {
    const storage = memory();
    saveDraft(storage, sample());
    storage.items.forEach((v, k) => storage.items.set(k, v.slice(0, 50)));
    expect(() => loadDraft(storage)).toThrow(AppError);
  });
});
