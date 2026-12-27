import { readFileSync } from "node:fs";
import circuit from "fkld/dist/extensions/circuit/index.js";
import { describe, expect, it } from "vitest";
import { AppError } from "../../../src/core/errors.js";
import { addPart, assignPad, newDesign, setJointPins } from "../../../src/model/design-commands.js";
import type { Design } from "../../../src/model/design.js";
import { type DraftStorage, loadDraft, parseDesign, saveDraft, serializeDesign, withConnectors } from "../../../src/model/design-io.js";
import type { RouteResult, TileSet } from "../../../src/model/route-result.js";

/** On the grid the app stores patterns on */
const fixture = <T>(name: string): T => JSON.parse(readFileSync(new URL(`../fixtures/${name}.json`, import.meta.url), "utf8"), (_, v: unknown) => (typeof v === "number" ? Number(v.toFixed(6)) + 0 : v)) as T;
const tiles = fixture<TileSet>("tetra-tiles");
const result = fixture<RouteResult>("tetra-result");
const pattern = tiles.faces.map(({ flat, folded }) => ({ flat, folded }));

function sample(): Design {
  const design = assignPad(addPart(newDesign("lamp", pattern), { footprint: "LED_1206", tile: 0, pos: [30.25, 20], rot: 90 }), "D1", "2", "PWR");
  return { ...setJointPins(setJointPins(design, 1, 3), 4, 5), params: { wHole: 9 } };
}

type Json = Record<string, any>;

/** The sample's file with one thing changed */
function broken(change: (file: Json, block: Json) => void): string {
  const file = JSON.parse(serializeDesign(sample(), tiles)) as Json;
  change(file, file[circuit.KEY] as Json);
  return JSON.stringify(file);
}

const reopened = (text: string): Design => withConnectors(parseDesign(text), tiles.joints);

const DAMAGED: [string, (file: Json, block: Json) => void, string][] = [
  ["no pattern", (f) => delete f.faces_vertices, "it has no pattern"],
  ["no faces", (f) => (f.faces_vertices = []), "it has no faces"],
  ["no folded form", (f) => delete f.file_frames, "it does not say how it looks folded"],
  ["a folded form of another pattern", (f) => f.file_frames[0].vertices_coords.pop(), "it does not say how it looks folded"],
  ["a flat folded form", (f) => (f.file_frames[0].vertices_coords[2] = [0, 1]), "folded vertex 2 is damaged"],
  ["a text vertex", (f) => (f.vertices_coords[1] = ["1", 2]), "vertex 1 is damaged"],
  ["a face past the last vertex", (f) => (f.faces_vertices[0] = [0, 1, 99]), "face 0 is damaged"],
  ["a two-cornered face", (f) => (f.faces_vertices[1] = [0, 1]), "face 1 is damaged"],
  ["an edge with one end", (f) => (f.edges_vertices[3] = [0]), "edge 3 is damaged"],
  ["a part on no face", (_, c) => (c.parts[0].face = 4), "parts[0].face"],
  ["a pad on no net", (_, c) => (c.pads[0].net = "VCC"), 'no net is called "VCC"'],
  ["an unknown footprint", (_, c) => (c.parts[0].footprint = "LED_9999"), 'the footprint "LED_9999" of D1 is not in the fab library'],
  ["a pad the part lacks", (_, c) => (c.pads[0].pad = "3"), 'LED_1206 (D1) has no pad "3"'],
  ["six pins", (_, c) => (c.connectors[0].pins = 6), "connectors[0] has 6 pins, not 2 to 5"],
  ["a circuit of a later version", (_, c) => (c.circuitSpec = "0.2.0"), "this reader knows"],
];

describe("design files", () => {
  it("come back as they were saved", () => {
    expect(reopened(serializeDesign(sample(), tiles))).toEqual(sample());
    const plain = newDesign("plain", pattern);
    expect(reopened(serializeDesign(plain, tiles))).toEqual(plain);
  });

  it("are valid for the circuit extension", () => {
    const file = JSON.parse(serializeDesign(sample(), tiles, result)) as object;
    expect(circuit.validate(file)).toEqual([]);
    expect(circuit.get(file)!.connectors.map((c) => c.pins)).toEqual([3, 5]);
  });

  it("carry the routing, which is left aside if another router made it", () => {
    const text = serializeDesign(sample(), tiles, result);
    expect(parseDesign(text).result).toEqual(result);
    expect(parseDesign(serializeDesign(sample(), tiles)).result).toBeNull();
    const file = JSON.parse(text) as Json;
    file[circuit.KEY].routing.router = "other";
    expect(parseDesign(JSON.stringify(file)).result).toBeNull();
    file[circuit.KEY].routing = { router: "chitos", result: { version: 1 } };
    expect(parseDesign(JSON.stringify(file)).result).toBeNull();
  });

  it.each(DAMAGED)("with %s are refused", (_, change, message) => {
    const text = broken(change);
    expect(() => parseDesign(text)).toThrow(AppError);
    expect(() => parseDesign(text)).toThrow(message);
  });

  it("from another program are refused by name", () => {
    expect(() => parseDesign("[]", "a.json")).toThrow(/a\.json is not an FKLD file/);
    expect(() => parseDesign("{}", "a.json")).toThrow(/a\.json is not an FKLD file/);
    expect(() => parseDesign("{ nope", "a.json")).toThrow(/a\.json is not JSON/);
  });

  it("are named after the file when they have no title", () => {
    expect(parseDesign(broken((f) => delete f.file_title), "night light").design.name).toBe("night light");
  });
});

describe("a bare pattern", () => {
  it("opens without parts, 70 mm along its longest side", () => {
    const text = broken((f) => {
      delete f[circuit.KEY];
      f.vertices_coords = f.vertices_coords.map((p: number[]) => p.map((v) => v / 10));
      f.file_frames[0].vertices_coords = f.file_frames[0].vertices_coords.map((p: number[]) => p.map((v) => v / 10));
    });
    const { design } = parseDesign(text);
    expect(design.parts).toEqual([]);
    design.pattern.forEach(({ flat }, i) => flat.forEach((p, k) => p.forEach((v, axis) => expect(v).toBeCloseTo(pattern[i]!.flat[k]![axis]!, 4))));
  });
});

describe("designs saved before they were FKLD files", () => {
  const early = (): Json => {
    const { pattern: tilesThen, ...rest } = sample();
    return { ...rest, mesh: { vertices: [], faces: [] }, longestEdge: 70, maxTiles: 12, pattern: tilesThen };
  };

  it("still open, turned off their first tile", () => {
    const { design } = parseDesign(JSON.stringify(early()));
    expect({ ...design, pattern }).toEqual(sample());
    expect(design.pattern[1]!.folded[1]).toEqual(pattern[1]!.folded[1]!.map((v, k) => (k === 0 ? v : -v)));
  });

  it("say so when they have no tiles", () => {
    const { pattern: _, ...rest } = early();
    expect(() => parseDesign(JSON.stringify(rest))).toThrow(/saved without its tiles/);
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
    };
  }

  it("is kept", () => {
    const storage = memory();
    expect(loadDraft(storage)).toBeNull();
    saveDraft(storage, sample(), tiles);
    expect(withConnectors(loadDraft(storage)!, tiles.joints)).toEqual(sample());
  });

  it("says so when the browser has no room, and keeps the last one", () => {
    const storage = memory(serializeDesign(sample(), tiles).length);
    saveDraft(storage, sample(), tiles);
    const bigger = { ...sample(), name: "a longer name than before" };
    expect(() => saveDraft(storage, bigger, tiles)).toThrow(/too large to autosave.*save it to a file/);
    expect(loadDraft(storage)!.design.name).toBe("lamp");
  });

  it("throws on a damaged one", () => {
    const storage = memory();
    saveDraft(storage, sample(), tiles);
    storage.items.forEach((v, k) => storage.items.set(k, v.slice(0, 50)));
    expect(() => loadDraft(storage)).toThrow(AppError);
  });
});
