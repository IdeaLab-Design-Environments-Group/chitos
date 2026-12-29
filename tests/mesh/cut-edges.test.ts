import { describe, expect, it } from "vitest";
import { cutAlongEdges, cutFlags, piecesLeft } from "../../src/mesh/cut-edges.js";
import { buildTopology } from "../../src/mesh/mesh.js";
import { kiriPlan } from "../fixtures/kiri-stages.js";
import { makeCube, makeGrid, makePyramid } from "../fixtures/targets.js";

describe("cutAlongEdges", () => {
  it("opens the cube along its plan to a disk, each corner copied once for each of its cuts", () => {
    const { topo, plan } = kiriPlan(makeCube());
    const cut = cutAlongEdges(topo, cutFlags(topo, plan));
    const { edges } = buildTopology(cut);
    expect(cut.vertices.length - edges.length + cut.faces.length).toBe(1);
    expect(edges.filter((e) => e.faces.length === 1)).toHaveLength(2 * plan.length);
    topo.vertices.forEach((p, v) => {
      const copies = [...cut.origVertex.keys()].filter((c) => cut.origVertex[c] === v);
      expect(copies).toHaveLength(plan.filter((e) => topo.edges[e]!.a === v || topo.edges[e]!.b === v).length);
      for (const c of copies) expect(cut.vertices[c]).toEqual(p);
    });
    expect(cut.faces.map((face) => face.map((v) => cut.origVertex[v]))).toEqual(topo.faces);
    expect(cut.origFace).toEqual([...topo.faces.keys()]);
  });

  it("leaves out edges at the boundary", () => {
    const pyramid = buildTopology(makePyramid(4));
    const { vertices, faces } = cutAlongEdges(pyramid, cutFlags(pyramid, [pyramid.edges.findIndex((e) => e.faces.length === 1)]));
    expect({ vertices, faces }).toEqual({ vertices: pyramid.vertices, faces: pyramid.faces });
  });
});

describe("piecesLeft", () => {
  // 3 by 3 vertices, 4 in the middle
  const grid = buildTopology(makeGrid(2, 2));
  it.each<[string, [number, number][], number]>([
    ["no cut", [], 1],
    ["a slit to the middle", [[1, 4]], 1],
    ["a cut across", [[1, 4], [4, 7]], 2],
    ["edges at the boundary", [[0, 1], [1, 2]], 1],
    ["an edge that cuts off a corner", [[1, 5]], 2],
  ])("counts the pieces after %s", (_, ends, count) => {
    const cuts = ends.map(([a, b]) => grid.edges.findIndex((e) => e.a === a && e.b === b));
    expect(cuts).not.toContain(-1);
    expect(piecesLeft(grid, cutFlags(grid, cuts))).toHaveLength(count);
  });
});
