import { describe, expect, it } from "vitest";
import { angleDefects } from "../../src/mesh/curvature.js";
import { buildTopology, innerEdges, type Topology } from "../../src/mesh/mesh.js";
import { planCuts, shortestPaths } from "../../src/mesh/plan-cuts.js";
import type { TriMesh } from "../../src/mesh/types.js";
import { kiriPlan, kiriStages } from "../fixtures/kiri-stages.js";
import { makeCube, makeDoubleSaddleFan, makeEnneper, makeGrid, makeOctahedron, makePyramid, makeSaddleFan, makeSaddleRoof } from "../fixtures/targets.js";

/** Whether no cuts close a ring, also none by way of the boundary, which counts as one place */
function isForest(topo: Topology, cuts: readonly number[]): boolean {
  const parent = topo.vertices.map((_, v) => v);
  const rootOf = (v: number): number => (parent[v] === v ? v : rootOf(parent[v]!));
  const [first, ...others] = topo.boundaryVertices;
  for (const v of others) parent[v] = first!;
  return cuts.every((e) => {
    const [a, b] = [rootOf(topo.edges[e]!.a), rootOf(topo.edges[e]!.b)];
    parent[a] = b;
    return a !== b;
  });
}

const cutsAt = (topo: Topology, cuts: readonly number[], v: number): number => topo.vertexEdges[v]!.filter((e) => cuts.includes(e)).length;

describe("shortestPaths", () => {
  const grid = buildTopology(makeGrid(2, 2, 10));
  const lengths = grid.edges.map((e) => e.length);

  it("measures ways along edges", () => {
    const { distance } = shortestPaths(grid, [0], lengths);
    expect(distance[0]).toBe(0);
    expect(distance[2]).toBeCloseTo(20, 9);
  });

  it("reaches ends but does not go on from them", () => {
    // all but the bottom row are ends, so the way to 2 runs along it
    const { distance, to } = shortestPaths(grid, [0], lengths, new Set([3, 4, 5, 6, 7, 8]));
    expect(distance[1]).toBeCloseTo(10, 9);
    expect(distance[2]).toBeCloseTo(20, 9);
    expect(to(2).map((e) => [grid.edges[e]!.a, grid.edges[e]!.b])).toEqual([[1, 2], [0, 1]]);
  });
});

/** Open cylinder: n bottom ring vertices (even ids), n top (odd ids) */
function makeOpenCylinder(n = 12, r = 30, h = 50): TriMesh {
  const vertices: TriMesh["vertices"] = [];
  const faces: TriMesh["faces"] = [];
  for (let i = 0; i < n; i++) {
    const u = (2 * Math.PI * i) / n;
    vertices.push({ x: r * Math.cos(u), y: r * Math.sin(u), z: 0 }, { x: r * Math.cos(u), y: r * Math.sin(u), z: h });
  }
  for (let i = 0; i < n; i++) {
    const [a, b, c, d] = [2 * i, 2 * i + 1, 2 * ((i + 1) % n), 2 * ((i + 1) % n) + 1];
    faces.push([a, c, d], [a, d, b]);
  }
  return { vertices, faces };
}

describe("planCuts", () => {
  it.each<[string, TriMesh, number]>([
    ["cube", makeCube(), 7],
    ["octahedron", makeOctahedron(), 5],
    ["open pyramid", makePyramid(4, 50, 30), 1],
    ["saddle fan", makeSaddleFan(), 1],
    ["flat grid", makeGrid(), 0],
  ])("cuts the %s to every vertex that is not flat, and no more", (_, mesh, count) => {
    const { topo, defects, plan } = kiriPlan(mesh);
    expect(plan).toHaveLength(count);
    expect(isForest(topo, plan)).toBe(true);
    defects.forEach((defect, v) => { if (defect !== 0) expect(cutsAt(topo, plan, v)).toBeGreaterThanOrEqual(1); });
  });

  it("joins the two rims of an open cylinder, so that it unfolds in one piece", () => {
    const { topo, plan } = kiriPlan(makeOpenCylinder());
    expect(plan).toHaveLength(1);
    const { a, b } = topo.edges[plan[0]!]!;
    expect((a + b) % 2).toBe(1);
    expect(kiriStages(makeOpenCylinder()).faces).toHaveLength(24);
  });

  it("cuts once at a single vertex that is not flat on a closed mesh", () => {
    const cube = buildTopology(makeCube());
    const plan = planCuts(cube, cube.vertices.map((_, v) => (v === 3 ? 1 : 0)));
    expect(plan).toHaveLength(1);
    expect(cutsAt(cube, plan, 3)).toBe(1);
  });

  it("gives every saddle next to the boundary its own cut to it", () => {
    // a tree would join them instead (6-7-8 along a row, reaching the boundary once)
    const { topo, defects, plan } = kiriPlan(makeSaddleRoof());
    const toBoundary = (v: number): number[] => topo.vertexEdges[v]!.filter((e) => topo.boundaryVertices.has(topo.edges[e]!.a) || topo.boundaryVertices.has(topo.edges[e]!.b));
    const near = [...defects.keys()].filter((v) => defects[v]! < 0 && toBoundary(v).length > 0);
    expect(near).toHaveLength(8);
    for (const v of near) expect(toBoundary(v).filter((e) => plan.includes(e))).toHaveLength(1);
    // the one in the middle has no edge to the boundary, so its cut runs through exactly one of them
    expect(near.filter((v) => cutsAt(topo, plan, v) === 2)).toHaveLength(1);
  });

  it("reaches every saddle, and the boundary no more than once with each tree of cuts", () => {
    for (const mesh of [makeSaddleRoof(3), makeSaddleRoof(), makeSaddleRoof(6), makeEnneper(), makeEnneper(5), makeDoubleSaddleFan()]) {
      const { topo, defects, plan } = kiriPlan(mesh);
      expect(isForest(topo, plan)).toBe(true);
      defects.forEach((defect, v) => { if (defect < 0) expect(cutsAt(topo, plan, v)).toBeGreaterThanOrEqual(1); });
    }
  });
});

describe("planCuts with rigid tiles", () => {
  /** A diamond prism. The short diagonal of its top and bottom is the nearest way across. */
  const at = (x: number, y: number, z: number) => ({ x, y, z });
  const ring = [[1, 0], [0, 5], [-1, 0], [0, -5]] as const;
  const prism: TriMesh = {
    vertices: [...ring.map(([x, y]) => at(x, y, 0)), ...ring.map(([x, y]) => at(x, y, 10))],
    faces: [
      [0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7],
      ...[0, 1, 2, 3].flatMap((i): [number, number, number][] => {
        const j = (i + 1) % 4;
        return [[i, j, j + 4], [i, j + 4, i + 4]];
      }),
    ],
  };
  const tileOf = prism.faces.map((_, f) => Math.floor(f / 2));
  const topo = buildTopology(prism);
  const inner = innerEdges(topo, tileOf);
  const cutsWith = (options: { tileOf?: number[] }) =>
    planCuts(topo, angleDefects(topo), options);

  it("cuts along the sides of tiles, not through them", () => {
    expect(inner.size).toBe(6);
    expect(cutsWith({}).filter((e) => inner.has(e))).toHaveLength(2);
    const cuts = cutsWith({ tileOf });
    expect(cuts.filter((e) => inner.has(e))).toEqual([]);
    expect(cuts).toHaveLength(7);
    expect(isForest(topo, cuts)).toBe(true);
  });

  it("goes through a tile where no side leads to a corner", () => {
    const cuts = cutsWith({ tileOf: prism.faces.map(() => 0) });
    expect(new Set(cuts.flatMap((e) => [topo.edges[e]!.a, topo.edges[e]!.b])).size).toBe(8);
    expect(isForest(topo, cuts)).toBe(true);
  });
});

describe("planCuts with variants", () => {
  it("gives other plans of the same length, each the same every time", () => {
    const topo = buildTopology(makeCube());
    const plan = (variant?: number) => planCuts(topo, angleDefects(topo), { variant });
    const length = (cuts: number[]): number => cuts.reduce((sum, e) => sum + topo.edges[e]!.length, 0);
    const plans = [0, 1, 2, 3, 4, 5].map((variant) => plan(variant));
    for (const cuts of plans) expect(length(cuts)).toBeCloseTo(length(plan()), 9);
    expect(new Set(plans.map((p) => p.join())).size).toBeGreaterThan(3);
    expect(plan(3)).toEqual(plans[3]);
  });
});
