import { describe, expect, it } from "vitest";
import { cutFlags } from "../../src/mesh/cut-edges.js";
import { buildTopology } from "../../src/mesh/mesh.js";
import {
  boundaryNeighbours,
  clearLength,
  extendLip,
  followLip,
  insideRing,
  slitDepths,
} from "../../src/mesh/slit-lips.js";
import type { Vec2 } from "../../src/mesh/types.js";
import { makeGrid } from "../fixtures/targets.js";

describe("boundaryNeighbours", () => {
  it("leaves out the diagonal between two triangles, and vertices of no face", () => {
    expect(boundaryNeighbours([[0, 1, 2], [0, 2, 3]], 5).map((n) => n.sort())).toEqual([[1, 3], [0, 2], [1, 3], [0, 2], []]);
  });
});

describe("slitDepths", () => {
  // 3 by 3 vertices, 4 in the middle
  const grid = buildTopology(makeGrid(2, 2, 10));

  it("is 0 on the boundary and 1 at the end of a slit of one edge", () => {
    const depths = slitDepths(grid, cutFlags(grid, [grid.edges.findIndex((e) => e.a === 1 && e.b === 4)]));
    expect(depths.get(1)).toBe(0);
    expect(depths.get(4)).toBe(1);
  });

  it("is missing where no cut leads", () => {
    expect(slitDepths(grid, cutFlags(grid, [])).has(4)).toBe(false);
  });
});

describe("followLip", () => {
  // boundary chain 0 – 1 – 2 – 3 – 4, each vertex lists its two neighbours
  const nbrs = [[1, 9], [0, 2], [1, 3], [2, 4], [3, 9]];
  const flat: Vec2[] = [
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 2, y: 0 }, // collinear with 0 and 1
    { x: 3, y: 1 }, // bend
    { x: 4, y: 2 }, // collinear with 2 and 3
  ];

  it("drops collinear points and keeps the bend", () => {
    const lip = followLip(flat, nbrs, 0, 1, (c) => c < 4);
    expect(lip).toEqual([flat[0], flat[2], flat[4]]);
  });

  it("stops at the first copy that does not pass", () => {
    expect(followLip(flat, nbrs, 0, 1, () => false)).toEqual([flat[0], flat[1]]);
    expect(followLip(flat, nbrs, 0, 1, (c) => c < 3)).toEqual([flat[0], flat[2], flat[3]]);
  });
});

describe("extendLip and clearLength", () => {
  it("extends along the last segment", () => {
    const p = extendLip([{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 3 }], 4);
    expect(p.x).toBeCloseTo(2, 12);
    expect(p.y).toBeCloseTo(7, 12);
  });

  it("is four bbox diagonals plus one", () => {
    expect(clearLength([{ x: 0, y: 0 }, { x: 3, y: 4 }, { x: 1, y: 1 }])).toBeCloseTo(21, 12);
    expect(clearLength([{ x: 5, y: 5 }])).toBeCloseTo(1, 12);
  });
});

describe("insideRing", () => {
  const square: Vec2[] = [
    { x: 0, y: 0 },
    { x: 2, y: 0 },
    { x: 2, y: 2 },
    { x: 0, y: 2 },
  ];

  it("inside, outside, and the boundary counted inside", () => {
    expect(insideRing(square, { x: 1, y: 1 })).toBe(true);
    expect(insideRing(square, { x: 3, y: 1 })).toBe(false);
    expect(insideRing(square, { x: -1e-3, y: 1 })).toBe(false);
    expect(insideRing(square, { x: 2, y: 1 })).toBe(true); // on an edge
    expect(insideRing(square, { x: 0, y: 0 })).toBe(true); // a corner
  });

  it("a non-convex ring: the notch is outside", () => {
    const notched: Vec2[] = [
      { x: 0, y: 0 },
      { x: 4, y: 0 },
      { x: 4, y: 4 },
      { x: 2, y: 1 },
      { x: 0, y: 4 },
    ];
    expect(insideRing(notched, { x: 2, y: 3 })).toBe(false);
    expect(insideRing(notched, { x: 2, y: 0.5 })).toBe(true);
  });
});
