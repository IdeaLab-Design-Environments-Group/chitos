/** Handle-loop cutting: slit a genus>0 mesh along its handle loops to make it genus 0 */
import { describe, expect, it } from "vitest";
import { condition } from "../../../src/pipeline/conditioning.js";
import { cutHandles } from "../../../src/pipeline/handle-cut.js";
import { buildTopology, countBoundaryLoops, eulerCharacteristic, innerEdges } from "../../../src/pipeline/mesh.js";
import type { TriMesh } from "../../../src/pipeline/types.js";
import { makeCube, makeTorus } from "./fixtures/targets.js";

const genus = (m: TriMesh): number => {
  const t = buildTopology(m);
  return (2 - countBoundaryLoops(m, t) - eulerCharacteristic(m, t)) / 2;
};

describe("cutHandles — handle-loop cutting", () => {
  it("slits a genus-1 torus down to genus 0 (no faces lost)", () => {
    const t = condition(makeTorus()).mesh;
    expect(genus(t)).toBe(1); // reproduces the old "genus 1 unsupported" rejection

    const { mesh, report } = cutHandles(t);
    expect(report.changed).toBeGreaterThan(0); // at least one handle cut
    expect(genus(mesh)).toBe(0); // now passes the genus-0 gate
    expect(mesh.faces.length).toBe(t.faces.length); // cutting only splits vertices
    expect(mesh.vertices.length).toBeGreaterThan(t.vertices.length); // lips split open
  });

  it("is a no-op on a genus-0 mesh (cube)", () => {
    const cube = condition(makeCube()).mesh;
    expect(genus(cube)).toBe(0);
    const { mesh, report } = cutHandles(cube);
    expect(report.changed).toBe(0);
    expect(mesh.vertices.length).toBe(cube.vertices.length);
    expect(mesh.faces.length).toBe(cube.faces.length);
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
    expect(genus(frame)).toBe(1);
    const inner = (m: TriMesh) => innerEdges(buildTopology(m), tileOf).size;
    expect(inner(cutHandles(frame).mesh)).toBeLessThan(16);
    const { mesh } = cutHandles(frame, tileOf);
    expect(genus(mesh)).toBe(0);
    expect(inner(mesh)).toBe(16);
  });
});
