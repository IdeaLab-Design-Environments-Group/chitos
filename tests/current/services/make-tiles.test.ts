import { describe, expect, it, vi } from "vitest";
import type { PatternTile } from "../../../src/model/design.js";
import type { TileSet } from "../../../src/model/route-result.js";
import { cutAndFold } from "../../../src/pipeline/cut-and-fold.js";
import { type MadeTiles, makeTiles } from "../../../src/services/make-tiles.js";
import { SURFACES } from "../fixtures/folded-tiles.js";

const INPUT = JSON.stringify({ mesh: { vertices: [], faces: [] }, longestEdge: 70, maxTiles: 12 });

/** The core with a surface to cut. Its pattern() only names what it was given. */
function core(surface: readonly PatternTile[], notes: string[] = [], sheets = 1) {
  const pattern = vi.fn((input: string) => {
    const faces = (JSON.parse(input) as { pattern: PatternTile[] }).pattern.map((tile, id) => ({ ...tile, id, sheet: id % sheets }));
    return JSON.stringify({ version: 1, faces, joints: [] });
  });
  return { surface: vi.fn(() => JSON.stringify({ tiles: surface, notes })), pattern };
}

const made = (router: ReturnType<typeof core>, input = INPUT): TileSet => (JSON.parse(makeTiles(router, input)) as MadeTiles).tiles;
/** Rounded as they are stored */
const stored = (pattern: readonly PatternTile[]): PatternTile[] => JSON.parse(JSON.stringify(pattern, (_, v: unknown) => (typeof v === "number" ? Number(v.toFixed(6)) + 0 : v))) as PatternTile[];
const polygons = (tiles: TileSet): PatternTile[] => tiles.faces.map(({ flat, folded }) => ({ flat, folded }));

describe("makeTiles", () => {
  it("cuts and folds the core's surface and has the core join it", () => {
    const router = core(SURFACES.house!, ["merged 4 faces"]);
    const tiles = made(router);
    expect(router.surface).toHaveBeenCalledWith(INPUT);
    expect(polygons(tiles)).toEqual(stored(cutAndFold(SURFACES.house!).pattern));
    expect(tiles.notes).toEqual(["merged 4 faces"]);
  });

  it("cuts the mesh itself unless the core had to change it", () => {
    const corners = SURFACES.cube!.flatMap((t) => t.folded);
    const mesh = { vertices: corners, faces: SURFACES.cube!.map((_, i) => [0, 1, 2, 3].map((k) => 4 * i + k)).reverse() };
    const input = JSON.stringify({ mesh, longestEdge: 70, maxTiles: 12 });
    const asGiven = stored(cutAndFold(SURFACES.cube!, mesh).pattern);
    const changed = stored(cutAndFold(SURFACES.cube!).pattern);
    expect(asGiven).not.toEqual(changed);
    expect(polygons(made(core(SURFACES.cube!), input))).toEqual(asGiven);
    expect(polygons(made(core(SURFACES.cube!, ["closed small gaps at 2 vertices"]), input))).toEqual(changed);
  });

  it("adds what the vents took to the notes", () => {
    const { notes } = made(core(SURFACES["saddle-roof"]!));
    expect(notes).toEqual([...cutAndFold(SURFACES["saddle-roof"]!).notes]);
  });

  it("tells how many sheets there are if more than one", () => {
    expect(made(core(SURFACES.cube!)).notes).toEqual([]);
    expect(made(core(SURFACES.cube!, ["merged 4 faces"], 2)).notes).toEqual(["laid out as 2 sheets", "merged 4 faces"]);
  });

  it("says why a model cannot be cut and folded", () => {
    const router = core(SURFACES["no-cuts"]!);
    expect(JSON.parse(makeTiles(router, INPUT))).toEqual({ error: "this model cannot be cut and folded: no cuts and vents were found that lay it flat" });
    expect(router.pattern).not.toHaveBeenCalled();
  });

  it("hands back the pattern it joined, to store", () => {
    const router = core(SURFACES.house!);
    const { pattern } = JSON.parse(makeTiles(router, INPUT)) as MadeTiles;
    expect(JSON.parse(router.pattern.mock.calls[0]![0])).toEqual({ pattern });
    expect(pattern).toEqual(stored(cutAndFold(SURFACES.house!).pattern));
  });

  it("joins a stored pattern as it is", () => {
    const router = core([]);
    const tiles = made(router, JSON.stringify({ pattern: SURFACES.cube }));
    expect(router.surface).not.toHaveBeenCalled();
    expect(polygons(tiles)).toEqual(SURFACES.cube);
    expect(tiles.notes).toEqual([]);
  });

  it("passes on what the core refuses", () => {
    const refused = '{"error":"no surface left"}';
    expect(makeTiles({ ...core([]), surface: () => refused }, INPUT)).toBe(refused);
    expect(makeTiles({ ...core(SURFACES.cube!), pattern: () => refused }, INPUT)).toBe(refused);
  });
});
