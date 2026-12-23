import { describe, expect, it } from "vitest";
import type { Vec2 } from "../../../src/model/route-result.js";
import { triangulate } from "../../../src/pipeline/triangulate.js";

const twiceArea = (ring: readonly Vec2[]): number =>
  ring.reduce((sum, [x, y], i) => sum + x * ring[(i + 1) % ring.length]![1] - ring[(i + 1) % ring.length]![0] * y, 0);

/** Every triangle anticlockwise, together the whole polygon, and each side of the outline on one triangle */
function expectTiling(ring: readonly Vec2[]): void {
  const triangles = triangulate(ring);
  expect(triangles).toHaveLength(ring.length - 2);
  const areas = triangles.map((t) => twiceArea(t.map((i) => ring[i]!)));
  expect(Math.min(...areas)).toBeGreaterThan(1e-3);
  expect(areas.reduce((a, b) => a + b)).toBeCloseTo(twiceArea(ring), 6);
  const sides = triangles.flatMap((t) => t.map((i, k) => `${i} ${t[(k + 1) % 3]}`));
  expect(new Set(sides).size).toBe(sides.length);
  ring.forEach((_, i) => expect(sides).toContain(`${i} ${(i + 1) % ring.length}`));
}

const turned = (ring: readonly Vec2[], angle: number): Vec2[] =>
  ring.map(([x, y]) => [x * Math.cos(angle) - y * Math.sin(angle), x * Math.sin(angle) + y * Math.cos(angle)]);

describe("triangulate", () => {
  const ELL: Vec2[] = [[0, 0], [30, 0], [30, 10], [10, 10], [10, 40], [0, 40]];
  const COMB: Vec2[] = [[0, 0], [50, 0], [50, 30], [40, 30], [40, 5], [30, 5], [30, 30], [20, 30], [20, 5], [10, 5], [10, 30], [0, 30]];

  it("covers convex and notched polygons", () => {
    expectTiling([[0, 0], [1, 0], [0, 1]]);
    expectTiling([[0, 0], [70, 0], [70, 70], [0, 70]]);
    expectTiling(ELL);
    expectTiling(COMB);
  });

  it("keeps corners on straight sides, without flat triangles", () => {
    const square: Vec2[] = [[0, 0], [10, 0], [25, 0], [70, 0], [70, 30], [70, 70], [35, 70], [0, 70], [0, 20]];
    // turned, so that the corners are only straight to rounding
    for (const angle of [0, 0.3, 1.1, 2.7]) {
      expectTiling(turned(square, angle));
      expectTiling(turned(COMB, angle));
    }
  });

  it("refuses an outline without area", () => {
    expect(() => triangulate([[0, 0], [1, 0], [2, 0], [3, 0]])).toThrow(/triangles/);
  });
});
