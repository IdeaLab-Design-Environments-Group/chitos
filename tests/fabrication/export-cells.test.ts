import { describe, expect, it } from "vitest";
import { splitIntoCells, type Cell } from "../../src/fabrication/export-cells.js";
import type { Vec2 } from "../../src/schema/route-result.js";

const rect = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const disc = (x: number, y: number, r: number, n = 24): Vec2[] =>
  Array.from({ length: n }, (_, i): Vec2 => [x + r * Math.cos((2 * Math.PI * i) / n), y + r * Math.sin((2 * Math.PI * i) / n)]);
const area = (p: readonly Vec2[]): number =>
  p.reduce((sum, a, i) => sum + (a[0] * p[(i + 1) % p.length]![1] - p[(i + 1) % p.length]![0] * a[1]) / 2, 0);
const areaIn = (cells: readonly Cell[], inside: (loops: readonly boolean[]) => boolean): number =>
  cells.filter((c) => inside(c.inside)).flatMap((c) => c.triangles).reduce((sum, t) => sum + area(t), 0);

/** Each side of a triangle is met by one other triangle, or is on the outside */
function expectConforming(cells: readonly Cell[], outline: number): void {
  const sides = new Map<string, number>();
  for (const t of cells.flatMap((c) => c.triangles)) {
    expect(area(t)).toBeGreaterThan(0);
    t.forEach((a, i) => sides.set(`${a}|${t[(i + 1) % 3]}`, (sides.get(`${a}|${t[(i + 1) % 3]}`) ?? 0) + 1));
  }
  expect([...sides.values()].every((n) => n === 1)).toBe(true);
  const open = [...sides.keys()].filter((k) => !sides.has(k.split("|").reverse().join("|")));
  const length = open.reduce((sum, k) => {
    const [a, b] = k.split("|").map((p) => p.split(",").map(Number)) as [number[], number[]];
    return sum + Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!);
  }, 0);
  expect(length).toBeCloseTo(outline, 2);
}

describe("splitIntoCells", () => {
  it("fills a single outline, either way round", () => {
    for (const loop of [rect(0, 0, 10, 4), rect(0, 0, 10, 4).reverse()]) {
      const { cells } = splitIntoCells([loop]);
      expect(cells).toHaveLength(1);
      expect(areaIn(cells, () => true)).toBeCloseTo(40, 6);
    }
  });

  it("fills a non-convex outline", () => {
    const { cells } = splitIntoCells([[[0, 0], [60, 0], [60, 30], [30, 30], [30, 60], [0, 60]]]);
    expect(areaIn(cells, () => true)).toBeCloseTo(2700, 6);
    expectConforming(cells, 240);
  });

  it("keeps a corner on a straight side", () => {
    const { cells } = splitIntoCells([[[0, 0], [5, 0], [10, 0], [10, 10], [0, 10]]]);
    expect(cells[0]!.triangles.flat().some(([x, y]) => x === 5 && y === 0)).toBe(true);
    expectConforming(cells, 40);
  });

  it("tells the inside of a hole from the shape round it", () => {
    const holes = [disc(10, 10, 2), disc(20, 12, 3), disc(30, 8, 1)];
    const { cells } = splitIntoCells([rect(0, 0, 40, 20), ...holes]);
    expect(cells).toHaveLength(4);
    const round = holes.reduce((sum, h) => sum + area(h), 0);
    expect(areaIn(cells, ([outline, ...others]) => outline! && !others.some(Boolean))).toBeCloseTo(800 - round, 1);
    expect(areaIn(cells, (loops) => loops.slice(1).some(Boolean))).toBeCloseTo(round, 1);
    expectConforming(cells, 120);
  });

  it("splits outlines that cross each other", () => {
    const { cells } = splitIntoCells([rect(0, 0, 10, 10), rect(5, 5, 15, 15)]);
    expect(cells.map((c) => c.inside.join()).sort()).toEqual(["false,true", "true,false", "true,true"]);
    expect(areaIn(cells, ([a, b]) => a! && b!)).toBeCloseTo(25, 6);
    expectConforming(cells, 60);
  });

  it("copes with outlines that share a side or a stretch of one", () => {
    const { cells } = splitIntoCells([rect(0, 0, 10, 10), rect(2, 0, 6, 5), rect(10, 3, 14, 7)]);
    expect(areaIn(cells, ([a, b]) => a! && !b)).toBeCloseTo(80, 6);
    expect(areaIn(cells, ([a, , c]) => !a && c!)).toBeCloseTo(16, 6);
    expectConforming(cells, 48);
  });

  it("puts a ring inside a ring", () => {
    const { cells } = splitIntoCells([rect(0, 0, 30, 30), disc(15, 15, 10), disc(15, 15, 5), disc(3, 3, 1)]);
    expect(cells).toHaveLength(4);
    expect(areaIn(cells, () => true)).toBeCloseTo(900, 1);
    expectConforming(cells, 120);
  });

  it("names the cell on each side of every edge", () => {
    const { cells, edges } = splitIntoCells([rect(0, 0, 10, 10), rect(4, 4, 6, 6)]);
    const outer = cells.findIndex((c) => !c.inside[1]);
    const between = edges.filter((e) => e.left !== null && e.right !== null);
    expect(between).toHaveLength(4);
    expect(edges.filter((e) => e.left === null || e.right === null).map((e) => e.left ?? e.right)).toEqual([outer, outer, outer, outer]);
  });

  it("handles many holes, some of them cut by another shape", () => {
    const holes = Array.from({ length: 40 }, (_, i) => disc(6 + 7 * (i % 10), 6 + 7 * Math.floor(i / 10) + 0.3 * (i % 3), 0.885));
    const { cells } = splitIntoCells([rect(0, 0, 75, 35), rect(10, 5, 41.3, 20.1), ...holes]);
    expect(areaIn(cells, () => true)).toBeCloseTo(75 * 35, 1);
    expectConforming(cells, 220);
  });
});
