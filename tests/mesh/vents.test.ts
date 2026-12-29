import { describe, expect, it } from "vitest";
import { cross, distance, dot, length, sub } from "../../src/geometry/vec3.js";
import { cutAlongEdges, cutFlags, type CutMesh } from "../../src/mesh/cut-edges.js";
import { layFlat, overlaps } from "../../src/mesh/flat-layout.js";
import { buildTopology, piecesAcross } from "../../src/mesh/mesh.js";
import { PipelineError, type TriMesh } from "../../src/mesh/types.js";
import { type FlatSheet, OutOfTimeError } from "../../src/mesh/unfold.js";
import { cutVents } from "../../src/mesh/vents.js";
import { flatAngleAt } from "../fixtures/flat-angle.js";
import { kiriPlan, kiriStages, type Planned } from "../fixtures/kiri-stages.js";
import { makeDoubleSaddleFan, makeEnneper, makeSaddleFan, makeSaddleRoof, makeTorus } from "../fixtures/targets.js";

const FULL_TURN = 2 * Math.PI;

const saddlesOf = (defects: number[]): number[] => [...defects.keys()].filter((v) => defects[v]! < 0);

/** The mesh cut along its plan and vented, before any further cut */
function firstCut({ topo, defects, plan }: Planned): CutMesh {
  const cut = cutFlags(topo, plan);
  return cutVents(topo, cut, cutAlongEdges(topo, cut), saddlesOf(defects), () => {});
}

/**
 * One piece without overlap, a full turn round every inner vertex, and at each vent a full turn over all copies.
 * The sum over copies catches a vent that does not count what another took round its vertex.
 */
function expectSound({ flat, vertices, faces, origVertex, vents }: FlatSheet): void {
  const topo = buildTopology({ vertices, faces });
  expect(piecesAcross(topo.across)).toHaveLength(1);
  expect(overlaps(flat, faces)).toEqual([]);
  const inner = [...flat.keys()].filter((v) => !topo.boundaryVertices.has(v)).map((v) => [v]);
  const vented = vents.map((v) => [...origVertex.keys()].filter((copy) => origVertex[copy] === v));
  for (const copies of [...inner, ...vented]) {
    expect(copies.length).toBeGreaterThan(0);
    expect(Math.abs(flatAngleAt(flat, faces, copies) - FULL_TURN)).toBeLessThan(1e-6);
  }
}

describe("vents", () => {
  it("takes the excess out at a single saddle, down to a full turn", () => {
    const { defects } = kiriPlan(makeSaddleFan());
    expect(saddlesOf(defects)).toEqual([0]);
    const sheet = kiriStages(makeSaddleFan());
    expect(sheet.vents).toEqual([0]);
    expectSound(sheet);
  });

  it("counts at the second saddle what the first vent took round it", () => {
    const { topo, defects } = kiriPlan(makeDoubleSaddleFan());
    expect(defects[0]).toBeLessThan(-0.5);
    expect(defects[1]).toBeLessThan(-0.5);
    expect(topo.faces.filter((f) => f.includes(0) && f.includes(1))).toHaveLength(2);
    const sheet = kiriStages(makeDoubleSaddleFan());
    expect([...sheet.vents].sort()).toEqual([0, 1]);
    expectSound(sheet);
  });

  it.each([["saddle fan", makeSaddleFan()], ["saddle roof", makeSaddleRoof()]] as const)("keeps every corner of the %s's sheet on the face it is part of", (_, mesh) => {
    const { topo } = kiriPlan(mesh);
    const { vertices, faces, origVertex, origFace } = kiriStages(mesh);
    expect(origVertex).toContain(-1);
    faces.forEach((face, f) => {
      const [a, b, c] = topo.faces[origFace[f]!]!.map((v) => topo.vertices[v]!);
      const normal = cross(sub(b!, a!), sub(c!, a!));
      const size = length(normal);
      for (const v of face) {
        const p = vertices[v]!;
        if (origVertex[v] !== -1) expect(distance(p, topo.vertices[origVertex[v]!]!)).toBe(0);
        expect(Math.abs(dot(normal, sub(p, a!))) / size).toBeLessThan(1e-6);
        for (const [from, to] of [[a!, b!], [b!, c!], [c!, a!]] as const) {
          expect(dot(normal, cross(sub(to, from), sub(p, from))) / size / distance(from, to)).toBeGreaterThan(-1e-6);
        }
      }
    });
  });

  it.each([["saddle roof", makeSaddleRoof()], ["Enneper patch", makeEnneper()]] as const)("lays the %s flat with many vents", { timeout: 30_000 }, (_, mesh) => {
    const sheet = kiriStages(mesh);
    expect(sheet.vents.length).toBeGreaterThanOrEqual(7);
    expectSound(sheet);
  });

  // narrow faces in line once made the carving go to and fro without end
  it("adds few faces to the saddle roof", () => {
    const planned = kiriPlan(makeSaddleRoof());
    expect(saddlesOf(planned.defects).length).toBeGreaterThanOrEqual(7);
    const cut = firstCut(planned);
    expect(cut.vents.length).toBeGreaterThanOrEqual(6);
    expect(cut.faces.length).toBeLessThanOrEqual(5 * planned.topo.faces.length);
  });

  it("ends soon on the Enneper patch, with vents or without", { timeout: 15_000 }, () => {
    const start = Date.now();
    try {
      firstCut(kiriPlan(makeEnneper()));
    } catch (err) {
      expect(err).toBeInstanceOf(PipelineError);
    }
    expect(Date.now() - start).toBeLessThan(5000);
  });

  // the slit of the saddle in the middle passes another one, and the sheet lies double between its lips
  it.each([4, 5, 6])("needs no further cut on a saddle roof of %i squares a side", (n) => {
    const planned = kiriPlan(makeSaddleRoof(n));
    const cut = firstCut(planned);
    expect(cut.vents.length).toBeGreaterThanOrEqual(saddlesOf(planned.defects).length / 2);
    expectSound({ ...cut, flat: layFlat(cut.vertices, cut.faces) });
  });

  // slits that meet leave no further cut, only swaps, which must end well inside the 20 s
  it.each<[string, TriMesh]>([["Enneper patch", makeEnneper(8)], ["torus", makeTorus(40, 15, 12, 8)]])("ends well inside the time on a fine %s", { timeout: 30_000 }, (_, mesh) => {
    const start = Date.now();
    let sheet: FlatSheet | null = null;
    try {
      sheet = kiriStages(mesh);
    } catch (err) {
      expect(err).toBeInstanceOf(PipelineError);
      expect(err).not.toBeInstanceOf(OutOfTimeError);
    }
    expect(Date.now() - start).toBeLessThan(10_000);
    if (sheet) {
      expect(sheet.vents.length).toBeGreaterThan(0);
      expectSound(sheet);
    }
  });

  it("refuses a saddle that no cut reaches", () => {
    const { topo, defects } = kiriPlan(makeSaddleFan());
    expect(() => firstCut({ topo, defects, plan: [] })).toThrow(/no cut reaches the saddle/);
  });
});
