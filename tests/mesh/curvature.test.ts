import { describe, expect, it } from "vitest";
import { angleDefects, FLAT_EPS } from "../../src/mesh/curvature.js";
import { buildTopology } from "../../src/mesh/mesh.js";
import { makeCube, makeGrid, makeIcosphere, makeOctahedron, makeSaddleFan, makeTetrahedron } from "../fixtures/targets.js";

describe("angleDefects", () => {
  it.each([["cube", makeCube(), Math.PI / 2], ["tetrahedron", makeTetrahedron(), Math.PI], ["octahedron", makeOctahedron(), (2 * Math.PI) / 3]] as const)("is the same at every corner of the %s", (_, mesh, defect) => {
    for (const d of angleDefects(buildTopology(mesh))) expect(d).toBeCloseTo(defect, 12);
  });

  it("adds up to two full turns over any closed solid (Gauss–Bonnet)", () => {
    for (const mesh of [makeCube(), makeTetrahedron(), makeIcosphere(1)]) {
      expect(angleDefects(buildTopology(mesh)).reduce((a, b) => a + b)).toBeCloseTo(4 * Math.PI, 9);
    }
  });

  it("is negative at a saddle and 0 on the boundary", () => {
    const [centre, ...ring] = angleDefects(buildTopology(makeSaddleFan()));
    expect(centre).toBeLessThan(-FLAT_EPS);
    expect(ring).toEqual([0, 0, 0, 0, 0, 0]);
  });

  it("is 0 where the surface is flat", () => {
    expect(new Set(angleDefects(buildTopology(makeGrid())))).toEqual(new Set([0]));
  });
});
