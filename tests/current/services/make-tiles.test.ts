import { describe, expect, it, vi } from "vitest";
import type { PatternTile } from "../../../src/model/design.js";
import type { TileSet } from "../../../src/model/route-result.js";
import { cutAndFold } from "../../../src/pipeline/cut-and-fold.js";
import { makeTiles } from "../../../src/services/make-tiles.js";
import { SURFACES } from "../fixtures/folded-tiles.js";

const INPUT = JSON.stringify({ mesh: { vertices: [], faces: [] }, longestEdge: 70, maxTiles: 12 });

/** The core with a surface as its own unfolding. Its pattern() only names what it was given. */
function core(surface: readonly PatternTile[], notes: string[] = [], sheets = 1) {
  const pattern = vi.fn((input: string) => {
    const faces = (JSON.parse(input) as { pattern: PatternTile[] }).pattern.map((tile, id) => ({ ...tile, id, sheet: id % sheets }));
    return JSON.stringify({ version: 1, faces, joints: [], notes: ["from the pattern"] });
  });
  return { tiles: vi.fn(() => JSON.stringify({ version: 1, faces: surface, joints: [], notes })), pattern };
}

const made = (router: ReturnType<typeof core>, input = INPUT): TileSet => JSON.parse(makeTiles(router, input)) as TileSet;
const polygons = (tiles: TileSet): PatternTile[] => tiles.faces.map(({ flat, folded }) => ({ flat, folded }));

describe("makeTiles", () => {
  it("cuts and folds the core's surface and has the core join it", () => {
    const router = core(SURFACES.house!, ["merged 4 faces"]);
    const tiles = made(router);
    expect(router.tiles).toHaveBeenCalledWith(INPUT);
    expect(polygons(tiles)).toEqual(cutAndFold(SURFACES.house!).pattern);
    expect(tiles.notes).toEqual(["merged 4 faces", "from the pattern"]);
  });

  it("cuts the mesh itself unless the core had to change it", () => {
    const corners = SURFACES.cube!.flatMap((t) => t.folded);
    const mesh = { vertices: corners, faces: SURFACES.cube!.map((_, i) => [0, 1, 2, 3].map((k) => 4 * i + k)).reverse() };
    const input = JSON.stringify({ mesh, longestEdge: 70, maxTiles: 12 });
    const asGiven = cutAndFold(SURFACES.cube!, mesh).pattern;
    const changed = cutAndFold(SURFACES.cube!).pattern;
    expect(asGiven).not.toEqual(changed);
    expect(polygons(made(core(SURFACES.cube!), input))).toEqual(asGiven);
    expect(polygons(made(core(SURFACES.cube!, ["laid out as 3 sheets"]), input))).toEqual(asGiven);
    expect(polygons(made(core(SURFACES.cube!, ["closed small gaps at 2 vertices"]), input))).toEqual(changed);
  });

  it("adds what the vents took to the notes", () => {
    const { notes } = made(core(SURFACES["saddle-roof"]!));
    expect(notes).toEqual([...cutAndFold(SURFACES["saddle-roof"]!).notes, "from the pattern"]);
  });

  it("counts the sheets it made, not those of the core's own unfolding", () => {
    expect(made(core(SURFACES.cube!, ["laid out as 3 sheets"])).notes).toEqual(["from the pattern"]);
    expect(made(core(SURFACES.cube!, ["laid out as 3 sheets"], 2)).notes).toEqual(["laid out as 2 sheets", "from the pattern"]);
  });

  it("keeps the core's own unfolding where the cut and fold finds none", () => {
    const router = core(SURFACES["no-cuts"]!, ["laid out as 3 sheets"]);
    const tiles = made(router);
    expect(tiles.faces).toEqual(SURFACES["no-cuts"]);
    expect(router.pattern).not.toHaveBeenCalled();
    expect(tiles.notes).toEqual(["laid out as 3 sheets", "used the simple unfolding instead of cut and fold: no cuts and vents were found that lay it flat"]);
  });

  it("joins a stored pattern as it is", () => {
    const router = core([]);
    const tiles = made(router, JSON.stringify({ pattern: SURFACES.cube }));
    expect(router.tiles).not.toHaveBeenCalled();
    expect(polygons(tiles)).toEqual(SURFACES.cube);
    expect(tiles.notes).toEqual(["from the pattern"]);
  });

  it("passes on what the core refuses", () => {
    const refused = '{"error":"no surface left"}';
    expect(makeTiles({ ...core([]), tiles: () => refused }, INPUT)).toBe(refused);
    expect(makeTiles({ ...core(SURFACES.cube!), pattern: () => refused }, INPUT)).toBe(refused);
  });
});
