import { describe, expect, it } from "vitest";
import { cutAlongEdges, cutFlags } from "../../src/mesh/cut-edges.js";
import { layFlat, overlaps } from "../../src/mesh/flat-layout.js";
import { buildTopology } from "../../src/mesh/mesh.js";
import type { TriMesh, Vec2, Vec3 } from "../../src/mesh/types.js";
import { flatAngleAt } from "../fixtures/flat-angle.js";
import { kiriPlan } from "../fixtures/kiri-stages.js";
import { makeCube, makePyramid } from "../fixtures/targets.js";

const countOverlaps = (flat: Vec2[], faces: [number, number, number][], most?: number): number => overlaps(flat, faces, most).length;

const trianglesOverlap = (a: Vec2[], b: Vec2[]): boolean => overlaps([...a, ...b], [[0, 1, 2], [3, 4, 5]]).length === 1;

/** Reference count over all pairs, one at a time, skipping vertex-sharing ones */
function allPairs(flat: Vec2[], faces: [number, number, number][]): number {
  let n = 0;
  for (let i = 0; i < faces.length; i++) {
    for (let j = i + 1; j < faces.length; j++) {
      if (faces[i]!.some((v) => faces[j]!.includes(v))) continue;
      if (trianglesOverlap(faces[i]!.map((v) => flat[v]!), faces[j]!.map((v) => flat[v]!))) n++;
    }
  }
  return n;
}

/** Seeded LCG */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32);
}

/** n triangles in a box, every third reuses a vertex of the previous */
function scatter(seed: number, n: number): { flat: Vec2[]; faces: [number, number, number][] } {
  const r = rng(seed);
  const flat: Vec2[] = [];
  const faces: [number, number, number][] = [];
  for (let f = 0; f < n; f++) {
    const cx = r() * 100;
    const cy = r() * 100;
    const base = flat.length;
    for (let k = 0; k < 3; k++) flat.push({ x: cx + (r() - 0.5) * 20, y: cy + (r() - 0.5) * 20 });
    const a = f % 3 === 2 ? faces[f - 1]![0] : base;
    faces.push([a, base + 1, base + 2]);
  }
  return { flat, faces };
}

describe("overlaps", () => {
  const T = (...at: [number, number][]): Vec2[] => at.map(([x, y]) => ({ x, y }));

  it("tells triangles apart that are disjoint or only touch", () => {
    const one = T([0, 0], [1, 0], [0, 1]);
    expect(trianglesOverlap(one, T([3, 3], [4, 3], [3, 4]))).toBe(false);
    expect(trianglesOverlap(one, T([1, 0], [2, 0], [1, 1]))).toBe(false);
    expect(trianglesOverlap(one, T([1, 0], [1, 1], [0, 1]))).toBe(false);
    expect(trianglesOverlap(T([0, 0], [2, 0], [0, 2]), T([0.5, 0.5], [2.5, 0.5], [0.5, 2.5]))).toBe(true);
  });

  it("matches the all-pairs count on random layouts", () => {
    for (let seed = 1; seed <= 20; seed++) {
      const { flat, faces } = scatter(seed, 60);
      expect(countOverlaps(flat, faces)).toBe(allPairs(flat, faces));
    }
  });

  it("empty and single-face layouts have no overlaps", () => {
    expect(countOverlaps([], [])).toBe(0);
    expect(countOverlaps([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }], [[0, 1, 2]])).toBe(0);
  });

  it("counts boxes that only touch at x (equal minX/maxX) like the all-pairs scan", () => {
    // two overlapping triangles with equal x-extents, plus one starting exactly at their maxX
    const flat: Vec2[] = [
      { x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 10 },
      { x: 0, y: 1 }, { x: 10, y: 1 }, { x: 0, y: 11 },
      { x: 10, y: 50 }, { x: 20, y: 50 }, { x: 10, y: 60 },
    ];
    const faces: [number, number, number][] = [[0, 1, 2], [3, 4, 5], [6, 7, 8]];
    expect(countOverlaps(flat, faces)).toBe(1);
    expect(countOverlaps(flat, faces)).toBe(allPairs(flat, faces));
  });

  it("vertex-sharing pairs articulate legally and are not counted", () => {
    const flat: Vec2[] = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 10 }, { x: 8, y: 8 }];
    expect(countOverlaps(flat, [[0, 1, 2], [0, 3, 1]])).toBe(0);
  });

  it("stops at cap + 1 once the count passes the cap", () => {
    const { flat, faces } = scatter(7, 80);
    const full = countOverlaps(flat, faces);
    expect(full).toBeGreaterThan(3);
    expect(countOverlaps(flat, faces, 2)).toBe(3);
    expect(countOverlaps(flat, faces, full)).toBe(full);
  });

  it("NaN vertices fall back to the all-pairs scan", () => {
    const { flat, faces } = scatter(3, 120);
    for (let v = 5; v < flat.length; v += 37) flat[v] = { x: Number.NaN, y: Number.NaN };
    expect(countOverlaps(flat, faces)).toBe(allPairs(flat, faces));
  });
});

describe("layFlat", () => {
  const cutCube = (skip = 0) => {
    const { topo, plan } = kiriPlan(makeCube());
    return cutAlongEdges(topo, cutFlags(topo, plan.slice(skip)));
  };

  it("keeps every length of the cube's net, without overlap", () => {
    const { vertices, faces } = cutCube();
    const flat = layFlat(vertices, faces);
    const apart = (p: Vec3 | (Vec2 & { z?: number }), q: Vec3 | (Vec2 & { z?: number })): number => Math.hypot(p.x - q.x, p.y - q.y, (p.z ?? 0) - (q.z ?? 0));
    for (const { a, b, length } of buildTopology({ vertices, faces }).edges) expect(apart(flat[a]!, flat[b]!) / length).toBeCloseTo(1, 9);
    expect(overlaps(flat, faces)).toEqual([]);
  });

  it("opens a gap as wide as the defect at the tip of a pyramid", () => {
    const { topo, defects, plan } = kiriPlan(makePyramid(4, 50, 30));
    const { vertices, faces, origVertex } = cutAlongEdges(topo, cutFlags(topo, plan));
    const tip = origVertex.flatMap((v, copy) => (v === 0 ? [copy] : []));
    expect(tip).toHaveLength(1);
    expect(flatAngleAt(layFlat(vertices, faces), faces, tip)).toBeCloseTo(2 * Math.PI - defects[0]!, 9);
  });

  it("refuses a cube with a corner left uncut", () => {
    const { vertices, faces } = cutCube(1);
    expect(() => layFlat(vertices, faces)).toThrow(/lies at two places|long, not/);
  });

  it("does not turn over what lies behind a face without height", () => {
    // the second face is a line, from corner 1 to 2 by way of 3
    const patch: TriMesh = {
      vertices: [{ x: 0, y: 0, z: 0 }, { x: 10, y: 0, z: 0 }, { x: 0, y: 10, z: 0 }, { x: 5, y: 5, z: 0 }, { x: 10, y: 10, z: 0 }],
      faces: [[0, 1, 2], [2, 1, 3], [2, 3, 4], [3, 1, 4]],
    };
    const flat = layFlat(patch.vertices, patch.faces);
    patch.vertices.forEach((v, i) => expect(Math.hypot(flat[i]!.x - v.x, flat[i]!.y - v.y), `corner ${i}`).toBeLessThan(1e-6));
  });
});
