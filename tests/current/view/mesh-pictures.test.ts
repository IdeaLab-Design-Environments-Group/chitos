import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { meshPictures, type Pictures } from "../../../scripts/mesh-pictures.js";
import { CORE, examplePictures } from "../../../scripts/example-pictures.js";
import { EXAMPLE_MESHES, TRACEFORM_1_MESHES } from "../../../src/model/example-meshes.js";
import type { TileSet, Vec2 } from "../../../src/model/route-result.js";
import { importMesh } from "../../../src/pipeline/mesh-import.js";

const at = (path: string): URL => new URL(`../../../${path}`, import.meta.url);
const shapes = (svg: string): Vec2[][] =>
  [...svg.matchAll(/<polygon (?:class="cloth" )?points="([^"]+)"/g)].map(([, points]) => points!.split(" ").map((p) => p.split(",").map(Number) as unknown as Vec2));
const area = (p: readonly Vec2[]): number => p.reduce((sum, [x, y], i) => sum + (x * p[(i + 1) % p.length]![1] - y * p[(i + 1) % p.length]![0]) / 2, 0);
const spread = (values: number[]): number => Math.max(...values) - Math.min(...values);

const drawn = async (fixture: string, file: string): Promise<{ tiles: TileSet; pictures: Pictures }> => {
  const tiles = JSON.parse(readFileSync(at(`tests/current/fixtures/${fixture}-tiles.json`), "utf8")) as TileSet;
  return { tiles, pictures: meshPictures(tiles.faces, await importMesh(file, new Uint8Array(readFileSync(at(`public/examples/${file}`))))) };
};

describe("meshPictures", () => {
  it("draws the net as the flat view does: every tile, y up, not turned", async () => {
    const { tiles: { faces }, pictures } = await drawn("cube", "sample-cube.stl");
    const polygons = shapes(pictures.flat);
    expect(polygons).toHaveLength(faces.length);
    const scale = spread(polygons.flat().map((p) => p[0])) / spread(faces.flatMap((f) => f.flat.map((p) => p[0])));
    const [origin, corner] = [faces[0]!.flat[0]!, polygons[0]![0]!];
    faces.forEach(({ flat }, i) => flat.forEach(([x, y], k) => {
      expect(polygons[i]![k]![0]).toBeCloseTo(corner[0] + scale * (x - origin[0]), 0);
      expect(polygons[i]![k]![1]).toBeCloseTo(corner[1] - scale * (y - origin[1]), 0);
    }));
    expect(pictures.flat.match(/class="tile"/g)).toHaveLength(faces.length);
    expect(pictures.flat.match(/class="hinge"/g)).toHaveLength(faces.filter((f) => f.hinge).length);
  });

  it("draws the folded solid from outside, whole and in the middle", async () => {
    const { pictures } = await drawn("cube", "sample-cube.stl");
    const polygons = shapes(pictures.folded);
    expect(polygons).toHaveLength(3);
    // clockwise on a page whose y points down, so nothing is seen from behind
    for (const p of polygons) expect(area(p)).toBeLessThan(0);
    const [xs, ys] = [polygons.flat().map((p) => p[0]), polygons.flat().map((p) => p[1])];
    expect((Math.min(...xs) + Math.max(...xs)) / 2).toBeCloseTo(120, 0);
    expect((Math.min(...ys) + Math.max(...ys)) / 2).toBeCloseTo(120, 0);
    expect(Math.min(...xs, ...ys)).toBeGreaterThan(10);
  });
});

describe("the pictures of the examples", () => {
  it.skipIf(!existsSync(CORE)).each([...EXAMPLE_MESHES, ...TRACEFORM_1_MESHES])("$title: are what the app makes of the file", async (example) => {
    const { folded, flat } = await examplePictures(example);
    const file = (name: string): string => readFileSync(at(`public/examples/pictures/${name}.svg`), "utf8");
    expect(file(example.slug)).toBe(folded);
    expect(file(`${example.slug}-flat`)).toBe(flat);
  });
});
