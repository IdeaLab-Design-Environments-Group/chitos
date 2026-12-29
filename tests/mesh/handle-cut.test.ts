import { describe, expect, it } from "vitest";
import { cutHandles } from "../../src/mesh/handle-cut.js";
import { buildTopology, genusOf, innerEdges } from "../../src/mesh/mesh.js";
import type { Triangle, TriMesh } from "../../src/mesh/types.js";
import { makeCube, makeTorus } from "../fixtures/targets.js";

describe("cutHandles", () => {
  it("slits a torus open without losing a face", () => {
    const torus = buildTopology(makeTorus());
    expect(genusOf(torus)).toBe(1);
    const open = cutHandles(torus);
    expect(genusOf(open)).toBe(0);
    expect(open.faces).toHaveLength(torus.faces.length);
    expect(open.vertices.length).toBeGreaterThan(torus.vertices.length);
  });

  it("slits two handles that hang together", () => {
    // a plate two squares thick with two square holes
    const cells = Array.from({ length: 15 }, (_, i) => [i % 5, Math.floor(i / 5)] as const).filter(([x, y]) => y !== 1 || x % 2 === 0);
    const filled = (x: number, y: number): boolean => cells.some(([p, q]) => p === x && q === y);
    const id = (x: number, y: number, z: number): number => x + 6 * y + 24 * z;
    const quads = cells.flatMap(([x, y]) => [
      [id(x, y, 1), id(x + 1, y, 1), id(x + 1, y + 1, 1), id(x, y + 1, 1)],
      [id(x, y, 0), id(x, y + 1, 0), id(x + 1, y + 1, 0), id(x + 1, y, 0)],
      ...(filled(x, y - 1) ? [] : [[id(x, y, 0), id(x + 1, y, 0), id(x + 1, y, 1), id(x, y, 1)]]),
      ...(filled(x + 1, y) ? [] : [[id(x + 1, y, 0), id(x + 1, y + 1, 0), id(x + 1, y + 1, 1), id(x + 1, y, 1)]]),
      ...(filled(x, y + 1) ? [] : [[id(x + 1, y + 1, 0), id(x, y + 1, 0), id(x, y + 1, 1), id(x + 1, y + 1, 1)]]),
      ...(filled(x - 1, y) ? [] : [[id(x, y + 1, 0), id(x, y, 0), id(x, y, 1), id(x, y + 1, 1)]]),
    ]);
    const plate = buildTopology({
      vertices: Array.from({ length: 48 }, (_, i) => ({ x: i % 6, y: Math.floor(i / 6) % 4, z: Math.floor(i / 24) })),
      faces: quads.flatMap(([a, b, c, d]): Triangle[] => [[a!, b!, c!], [a!, c!, d!]]),
    });
    expect(genusOf(plate)).toBe(2);
    expect(genusOf(cutHandles(plate))).toBe(0);
  });

  it("leaves a mesh without handles as it is", () => {
    const cube = buildTopology(makeCube());
    expect(cutHandles(cube)).toBe(cube);
  });
});

describe("cutHandles with rigid tiles", () => {
  /** A square frame with a square hole, 16 four-cornered tiles */
  const loop = [[0, 0], [3, 0], [3, 3], [0, 3]];
  const hole = [[1, 1], [2, 1], [2, 2], [1, 2]];
  const vertices = [0, 1].flatMap((z) => [...loop, ...hole].map(([x, y]) => ({ x: x!, y: y!, z })));
  const quads = [0, 1, 2, 3].flatMap((i) => {
    const j = (i + 1) % 4;
    return [[i, i + 4, j + 4, j], [i + 8, j + 8, j + 12, i + 12], [i, j, j + 8, i + 8], [i + 4, i + 12, j + 12, j + 4]];
  });
  const frame: TriMesh = { vertices, faces: quads.flatMap(([a, b, c, d]): [number, number, number][] => [[a!, b!, c!], [a!, c!, d!]]) };
  const tileOf = frame.faces.map((_, f) => Math.floor(f / 2));

  it("cuts along the sides of tiles, not through them", () => {
    const topo = buildTopology(frame);
    expect(genusOf(topo)).toBe(1);
    expect(innerEdges(cutHandles(topo), tileOf).size).toBeLessThan(16);
    const open = cutHandles(topo, tileOf);
    expect(genusOf(open)).toBe(0);
    expect(innerEdges(open, tileOf).size).toBe(16);
  });
});
