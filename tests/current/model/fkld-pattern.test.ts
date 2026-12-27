import { describe, expect, it } from "vitest";
import type { PatternTile } from "../../../src/model/design.js";
import { edgeOfSide, facesWithoutFlatEdges, type FoldFile, foldPattern, sideOfEdge, tilesOfFaces, withLongestSide, withoutStraightCorners } from "../../../src/model/fkld-pattern.js";
import { SURFACES } from "../fixtures/folded-tiles.js";
import { joined } from "../fixtures/joined-tiles.js";
import { cutAndFold } from "../../../src/pipeline/cut-and-fold.js";

const square = (x: number): PatternTile["flat"] => [[x, 0], [x + 10, 0], [x + 10, 10], [x, 10]];
/** Two squares on one hinge, the second turned up or down */
const bent = (up: 1 | -1): PatternTile[] => [
  { flat: square(0), folded: square(0).map(([x, y]) => [x, y, 0]) },
  { flat: square(10), folded: square(10).map(([x, y]) => [10, y, up * (x - 10)]) },
];
const write = (pattern: readonly PatternTile[]): FoldFile & Record<string, any> => foldPattern(pattern, joined(pattern).faces);

describe("foldPattern", () => {
  it("gives a valley a positive and a mountain a negative angle", () => {
    for (const [up, assignment, angle] of [[1, "V", 90], [-1, "M", -90]] as const) {
      const file = write(bent(up));
      const hinge = file.edges_assignment!.findIndex((a) => a !== "B");
      expect(file.edges_assignment![hinge]).toBe(assignment);
      expect(file.edges_foldAngle[hinge]).toBeCloseTo(angle, 4);
      expect(file.edges_assignment!.filter((a) => a === "B")).toHaveLength(6);
    }
  });

  it("shares the vertices of a hinge, and marks seams as cuts", () => {
    const { pattern } = cutAndFold(SURFACES.cube!);
    const file = write(pattern);
    expect(file.vertices_coords).toHaveLength(14);
    expect(file.edges_vertices).toHaveLength(19);
    const count = (a: string): number => file.edges_assignment!.filter((x) => x === a).length;
    expect([count("M"), count("C")]).toEqual([5, 14]);
    file.edges_assignment!.forEach((a, i) => expect(file["fkld:edges_cutType"][i]).toBe(a === "C" ? "seam" : null));
  });

  it("comes back as it was", () => {
    const { pattern } = cutAndFold(SURFACES["box-on-box"]!);
    const file = write(pattern);
    const back = tilesOfFaces(file.faces_vertices!, file.vertices_coords!, file.file_frames![0]!.vertices_coords!);
    back.forEach((tile, i) => (["flat", "folded"] as const).forEach((pose) => tile[pose].forEach((p, k) => p.forEach((v, axis) => {
      expect(v).toBeCloseTo(pattern[i]![pose][k]![axis]!, 2);
    }))));
  });

  it("finds a tile's side again by its edge", () => {
    const file = write(cutAndFold(SURFACES.cube!).pattern);
    file.edges_vertices!.forEach((_, edge) => expect(edgeOfSide(file, sideOfEdge(file, edge)!)).toBe(edge));
    expect(sideOfEdge({ ...file, edges_vertices: [[0, 0]] }, 0)).toBeNull();
  });
});

describe("facesWithoutFlatEdges", () => {
  // a 3 by 3 grid of vertices
  const grid = (faces: number[][], flat: [number, number][]): FoldFile => ({ faces_vertices: faces, edges_vertices: flat, edges_assignment: flat.map(() => "F") });

  it("joins the triangles of a flat face, and leaves folds", () => {
    const file: FoldFile = { faces_vertices: [[0, 1, 4], [0, 4, 3], [1, 2, 5, 4]], edges_vertices: [[0, 4], [1, 4]], edges_assignment: ["F", "M"] };
    const rings = facesWithoutFlatEdges(file);
    expect(rings).toHaveLength(2);
    expect([...rings[0]!].sort()).toEqual([0, 1, 3, 4]);
    expect(rings[1]).toEqual([1, 2, 5, 4]);
  });

  it("keeps the pieces of a face with a hole", () => {
    const ring = [[0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];
    expect(facesWithoutFlatEdges(grid(ring, [[1, 5], [2, 6], [3, 7], [0, 4]]))).toEqual(ring);
  });
});

describe("withoutStraightCorners", () => {
  it("drops a corner on a straight line, unless another tile turns there", () => {
    const flat: PatternTile["flat"] = [[0, 0], [5, 0], [10, 0], [10, 10], [0, 10]];
    const long: PatternTile = { flat, folded: flat.map(([x, y]) => [x, y, 0]) };
    expect(withoutStraightCorners([long])[0]!.flat).toEqual(square(0));
    const beside: PatternTile = { flat: [[0, -9], [5, -9], [5, 0]], folded: [[0, -9, 0], [5, -9, 0], [5, 0, 0]] };
    expect(withoutStraightCorners([long, beside])[0]).toEqual(long);
  });
});

it("withLongestSide scales both poses", () => {
  const [tile] = withLongestSide([{ flat: square(0), folded: square(0).map(([x, y]) => [x, 0, y]) }], 70);
  expect(tile!.flat[2]).toEqual([70, 70]);
  expect(tile!.folded[2]).toEqual([70, 0, 70]);
});
