import { describe, expect, it } from "vitest";
import { angleDefects } from "../../src/mesh/curvature.js";
import { overlaps } from "../../src/mesh/flat-layout.js";
import { buildTopology, innerEdges, piecesAcross } from "../../src/mesh/mesh.js";
import { planCuts } from "../../src/mesh/plan-cuts.js";
import { triangulate } from "../../src/mesh/triangulate.js";
import type { TriMesh } from "../../src/mesh/types.js";
import { type FlatSheet, OutOfTimeError, unfold } from "../../src/mesh/unfold.js";
import { kiriPlan, kiriStages } from "../fixtures/kiri-stages.js";
import { makeCube, makeIcosphere } from "../fixtures/targets.js";

function expectOneSheet({ flat, vertices, faces }: FlatSheet): void {
  expect(piecesAcross(buildTopology({ vertices, faces }).across)).toHaveLength(1);
  expect(overlaps(flat, faces)).toEqual([]);
}

/** Lengths of all open sides together, twice that of the cuts of a closed mesh */
const outline = (sheet: FlatSheet): number => buildTopology(sheet).edges.reduce((sum, e) => sum + (e.faces.length === 1 ? e.length : 0), 0);

describe("unfold", () => {
  it("lays the cube out along the plan alone", () => {
    const sheet = kiriStages(makeCube());
    expectOneSheet(sheet);
    expect(sheet.vents).toEqual([]);
    expect(outline(sheet)).toBeCloseTo(2 * 700, 9);
  });

  it("cuts the icosphere further until nothing overlaps", { timeout: 60000 }, () => {
    const { topo, plan } = kiriPlan(makeIcosphere(1));
    const sheet = kiriStages(makeIcosphere(1));
    expectOneSheet(sheet);
    expect(sheet.faces).toHaveLength(topo.faces.length);
    expect(outline(sheet)).toBeGreaterThan(2 * plan.reduce((sum, e) => sum + topo.edges[e]!.length, 0) - 1e-9);
  });

  it("refuses a plan that parts the sheet", () => {
    const { topo, defects } = kiriPlan(makeCube());
    expect(() => unfold(topo, defects, [...topo.edges.keys()])).toThrow(/parts the sheet/);
  });
});

describe("unfold with rigid tiles", () => {
  it("relieves an overlap along the sides of tiles, not through them", () => {
    // a low prism whose sides overlap when it is cut along the planned edges only
    const ring = [[1, 0], [2.8, 8.6], [-2.4, 1.8], [-4, -2.9], [0.6, -1.9]] as const;
    const n = ring.length;
    const base = triangulate(ring);
    const prism: TriMesh = {
      vertices: [0, 2].flatMap((z) => ring.map(([x, y]) => ({ x, y, z }))),
      faces: [
        ...base.map(([a, b, c]): [number, number, number] => [a, c, b]),
        ...base.map(([a, b, c]): [number, number, number] => [a + n, b + n, c + n]),
        ...ring.flatMap((_, i): [number, number, number][] => {
          const j = (i + 1) % n;
          return [[i, j, j + n], [i, j + n, i + n]];
        }),
      ],
    };
    const tileOf = prism.faces.map((_, f) => (f < 2 * base.length ? Math.floor(f / base.length) : 2 + Math.floor((f - 2 * base.length) / 2)));
    const topo = buildTopology(prism);
    const inner = innerEdges(topo, tileOf);
    const defects = angleDefects(topo);
    const plan = planCuts(topo, defects, { tileOf });
    expect(plan.filter((e) => inner.has(e))).toEqual([]);

    /** How many cuts go through tiles, once more than the planned ones were needed */
    const throughTiles = (options: { tileOf?: number[] }): number => {
      const sheet = unfold(topo, defects, plan, options);
      expectOneSheet(sheet);
      const between = (a: number, b: number): string => [a, b].sort((p, q) => p - q).join();
      const open = new Set(buildTopology(sheet).edges.filter((e) => e.faces.length === 1).map((e) => between(sheet.origVertex[e.a]!, sheet.origVertex[e.b]!)));
      const cuts = [...topo.edges.keys()].filter((e) => open.has(between(topo.edges[e]!.a, topo.edges[e]!.b)));
      expect(cuts.some((e) => !plan.includes(e))).toBe(true);
      return cuts.filter((e) => inner.has(e)).length;
    };
    expect(throughTiles({})).toBe(1);
    expect(throughTiles({ tileOf })).toBe(0);
    expect(() => unfold(topo, defects, plan, { tileOf, deadline: Date.now() - 1 })).toThrow(OutOfTimeError);
  });
});
