import { existsSync, readFileSync } from "node:fs";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { CORE } from "../../../scripts/load-core.js";
import { makeExample } from "../../../scripts/make-example.js";
import { modelPictures } from "../../../scripts/model-pictures.js";
import { CIRCUIT_EXAMPLES, TRACEFORM_1_EXAMPLES } from "../../../src/model/examples.js";
import type { Vec2 } from "../../../src/model/route-result.js";
import { stood, tilesScene } from "./net-dom.js";

const at = (path: string): URL => new URL(`../../../${path}`, import.meta.url);
const shapes = (svg: string): Vec2[][] =>
  [...svg.matchAll(/<polygon (?:class="cloth" )?points="([^"]+)"/g)].map(([, points]) => points!.split(" ").map((p) => p.split(",").map(Number) as unknown as Vec2));
const area = (p: readonly Vec2[]): number => p.reduce((sum, [x, y], i) => sum + (x * p[(i + 1) % p.length]![1] - y * p[(i + 1) % p.length]![0]) / 2, 0);
const spread = (values: number[]): number => Math.max(...values) - Math.min(...values);

const drawnCube = () => {
  const { faces } = tilesScene("cube");
  return { faces, pictures: modelPictures(faces, stood(faces, new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2))) };
};

describe("modelPictures", () => {
  it("draws the net as the flat view does: every tile, y up, not turned", () => {
    const { faces, pictures } = drawnCube();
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

  it("draws the folded solid from outside, whole and in the middle", () => {
    const { pictures } = drawnCube();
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

describe("the examples", () => {
  it.skipIf(!existsSync(CORE)).each([...CIRCUIT_EXAMPLES, ...TRACEFORM_1_EXAMPLES])("$title: file and pictures are what `npm run examples` makes of the model", async (example) => {
    const { fkld, folded, flat } = await makeExample(example);
    const file = (name: string): string => readFileSync(at(`public/examples/${name}`), "utf8");
    expect(file(`${example.slug}.fkld`)).toBe(fkld);
    expect(file(`pictures/${example.slug}.svg`)).toBe(folded);
    expect(file(`pictures/${example.slug}-flat.svg`)).toBe(flat);
  }, 30_000);
});
