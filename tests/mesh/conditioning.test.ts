import { describe, expect, it } from "vitest";
import { dropDegenerates, weldVertices } from "../../src/mesh/conditioning.js";
import { buildTopology, genusOf } from "../../src/mesh/mesh.js";
import type { TriMesh } from "../../src/mesh/types.js";
import { makeCube } from "../fixtures/targets.js";

describe("weldVertices", () => {
  it("welds the triangles of an STL file back to the cube's 8 vertices", () => {
    const { vertices, faces } = makeCube();
    const soup: TriMesh = { vertices: faces.flatMap((face) => face.map((v) => vertices[v]!)), faces: faces.map((_, f) => [3 * f, 3 * f + 1, 3 * f + 2]) };
    const welded = weldVertices(soup);
    expect(welded.vertices).toHaveLength(8);
    expect(genusOf(buildTopology(welded))).toBe(0);
  });

  it("welds copies that straddle a quantization cell boundary", () => {
    // 0.5e-4 mm is on a cell edge, so ±1e-9 noise rounds the copies apart
    const at = (c: number) => ({ x: c, y: c, z: c });
    const soup: TriMesh = {
      vertices: [at(0.5e-4 - 1e-9), { x: 10, y: 0, z: 0 }, { x: 0, y: 10, z: 0 }, at(0.5e-4 + 1e-9), { x: 0, y: 0, z: 10 }],
      faces: [[0, 1, 2], [3, 2, 4]],
    };
    const { vertices, faces } = weldVertices(soup);
    expect(vertices).toHaveLength(4);
    expect(faces[1]![0]).toBe(faces[0]![0]);
  });

  it("keeps vertices farther apart than the tolerance distinct", () => {
    const soup: TriMesh = { vertices: [{ x: 0, y: 0, z: 0 }, { x: 3e-4, y: 0, z: 0 }, { x: 0, y: 10, z: 0 }], faces: [[0, 1, 2]] };
    expect(weldVertices(soup).vertices).toHaveLength(3);
  });
});

describe("dropDegenerates", () => {
  it("drops a zero-area sliver and its orphaned vertex", () => {
    const cube = makeCube();
    const [a, b] = [cube.vertices[0]!, cube.vertices[1]!];
    const onEdge = { x: (a.x + b.x) / 2, y: a.y, z: a.z };
    const { vertices, faces } = dropDegenerates({ vertices: [onEdge, ...cube.vertices], faces: [[1, 2, 0], ...cube.faces.map(([i, j, k]): [number, number, number] => [i + 1, j + 1, k + 1])] });
    expect({ vertices, faces }).toEqual(cube);
  });
});
