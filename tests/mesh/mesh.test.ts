import { describe, expect, it } from "vitest";
import { boundaryLoops, buildTopology, cornerAngle, faceOf, genusOf, piecesAcross, sidesAcross } from "../../src/mesh/mesh.js";
import { PipelineError, type Triangle, type TriMesh, type Vec3 } from "../../src/mesh/types.js";
import { makeCube, makeGrid, makeIcosphere, makeTorus } from "../fixtures/targets.js";

const points = (count: number): Vec3[] => Array.from({ length: count }, (_, i) => ({ x: i, y: i * i, z: 0 }));

describe("buildTopology", () => {
  it.each([["cube", makeCube(), 8, 18], ["icosphere", makeIcosphere(1), 42, 120]] as const)("finds the edges of a closed %s, each between two faces", (_, mesh, vertices, edges) => {
    const topo = buildTopology(mesh);
    expect(mesh.vertices).toHaveLength(vertices);
    expect(topo.edges).toHaveLength(edges);
    for (const { a, b, faces } of topo.edges) {
      expect(a).toBeLessThan(b);
      expect(faces).toHaveLength(2);
      for (const f of faces) expect(mesh.faces[f]).toEqual(expect.arrayContaining([a, b]));
    }
    expect(topo.boundaryVertices.size).toBe(0);
    expect(boundaryLoops(topo)).toEqual([]);
    expect(genusOf(topo)).toBe(0);
  });

  it("orders the faces round a vertex, each joined to the one before by its side there", () => {
    const { faces, fans, sideEdge, edges } = buildTopology(makeCube());
    fans.forEach((fan, v) => {
      expect(fan.length).toBeGreaterThanOrEqual(4);
      fan.forEach((corner, i) => {
        expect(faces[faceOf(corner)]![corner % 3]).toBe(v);
        expect([...edges[sideEdge[corner]!]!.faces].sort()).toEqual([faceOf(corner), faceOf(fan.at(i - 1)!)].sort());
      });
    });
  });

  it("finds the boundary of a sheet, where fans start", () => {
    const topo = buildTopology(makeGrid(1, 1));
    expect(boundaryLoops(topo)).toEqual([[0, 1, 2, 3]]);
    for (const [corner] of topo.fans) expect(topo.across[corner!]).toBe(-1);
    expect(genusOf(topo)).toBe(0);
  });

  it("finds each loop of a boundary, and the handle of a torus", () => {
    const grid = makeGrid(3, 3);
    const holed = buildTopology({ ...grid, faces: grid.faces.filter((_, f) => f !== 8 && f !== 9) });
    expect(boundaryLoops(holed)).toEqual([[0, 1, 2, 3, 4, 7, 8, 11, 12, 13, 14, 15], [5, 6, 9, 10]]);
    expect(genusOf(holed)).toBe(0);
    expect(genusOf(buildTopology(makeTorus()))).toBe(1);
  });

  const cube = makeCube();
  it.each<[string, TriMesh]>([
    ["two faces that run the same way along an edge", { vertices: points(4), faces: [[0, 1, 2], [0, 1, 3]] }],
    ["faces that meet in a point only", { vertices: points(5), faces: [[0, 1, 2], [0, 3, 4]] }],
    ["a face turned over", { ...cube, faces: cube.faces.map(([a, b, c], f) => (f === 5 ? [a, c, b] : [a, b, c])) }],
    ["a repeated face", { ...cube, faces: [...cube.faces, cube.faces[3]!] }],
    ["a third face on an edge", { vertices: [...cube.vertices, { x: -99, y: -99, z: -99 }], faces: [...cube.faces, [cube.faces[0]![0], cube.faces[0]![1], 8]] }],
    ["a third face on an edge, turned over", { vertices: [...cube.vertices, { x: -99, y: -99, z: -99 }], faces: [[cube.faces[0]![1], cube.faces[0]![0], 8], ...cube.faces] }],
    ["one triangle seen from both sides", { vertices: points(3), faces: [[0, 1, 2], [2, 1, 0]] }],
  ])("refuses %s", (_, mesh) => {
    expect(() => buildTopology(mesh)).toThrow(PipelineError);
  });
});

describe("piecesAcross", () => {
  const piecesOf = (faces: Triangle[]): number[][] => piecesAcross(sidesAcross(faces, 9));

  it("joins faces over sides, not corners, each piece from its lowest face", () => {
    expect(piecesOf([])).toEqual([]);
    expect(piecesOf([[0, 1, 2], [4, 5, 6], [2, 1, 3], [5, 4, 7]])).toEqual([[0, 2], [1, 3]]);
    expect(piecesOf([[0, 1, 2], [0, 3, 4]])).toEqual([[0], [1]]);
  });

  it("joins faces that meet only by way of later ones", () => {
    expect(piecesOf([[0, 1, 2], [4, 3, 5], [2, 3, 4], [2, 1, 3]])).toEqual([[0, 3, 2, 1]]);
  });
});

describe("cornerAngle", () => {
  it("is right for wide and for very thin corners", () => {
    const at = (x: number, y: number): Vec3 => ({ x, y, z: 0 });
    expect(cornerAngle(at(0, 0), at(1, 0), at(0.5, Math.sqrt(3) / 2))).toBeCloseTo(Math.PI / 3, 12);
    expect(cornerAngle(at(0, 0), at(1, 0), at(1, 1e-9))).toBeCloseTo(1e-9, 18);
  });
});
