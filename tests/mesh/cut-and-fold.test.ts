import { describe, expect, it } from "vitest";
import type { PatternTile, PolyMesh } from "../../src/schema/design.js";
import { area, convexOverlap } from "../../src/geometry/polygon.js";
import type { Vec2, Vec3 } from "../../src/schema/route-result.js";
import { cutAndFold, CutAndFoldError } from "../../src/mesh/cut-and-fold.js";
import { buildTopology } from "../../src/mesh/mesh.js";
import { triangulate } from "../../src/mesh/triangulate.js";
import type { TriMesh } from "../../src/mesh/types.js";
import { SURFACES } from "../fixtures/folded-tiles.js";
import { kiriStages } from "../fixtures/kiri-stages.js";

const apart = (p: readonly number[], q: readonly number[]): number => Math.hypot(...p.map((v, k) => v - q[k]!));
const sidesOf = <T,>(ring: readonly T[]): [T, T][] => ring.map((p, i) => [p, ring[(i + 1) % ring.length]!]);
const totalArea = (tiles: readonly PatternTile[]): number => tiles.reduce((sum, t) => sum + area(t.flat), 0);

function trianglesOf(tiles: readonly PatternTile[]): TriMesh {
  const mesh: TriMesh = { vertices: [], faces: [] };
  for (const { flat, folded } of tiles) {
    const first = mesh.vertices.length;
    mesh.vertices.push(...folded.map(([x, y, z]) => ({ x, y, z })));
    mesh.faces.push(...triangulate(flat).map(([a, b, c]): [number, number, number] => [a + first, b + first, c + first]));
  }
  return mesh;
}

/** Six times the volume inside */
function volume(tiles: readonly PatternTile[]): number {
  const { vertices, faces } = trianglesOf(tiles);
  return faces.reduce((sum, [i, j, k]) => {
    const [a, b, c] = [vertices[i]!, vertices[j]!, vertices[k]!];
    return sum + a.x * (b.y * c.z - b.z * c.y) + a.y * (b.z * c.x - b.x * c.z) + a.z * (b.x * c.y - b.y * c.x);
  }, 0);
}

/** For each side, those running the other way between the same two points */
function matches(tiles: readonly PatternTile[], pose: "flat" | "folded"): { tile: number; partners: number[] }[] {
  const sides = tiles.flatMap((t, tile) => sidesOf<readonly number[]>(t[pose]).map(([a, b]) => ({ tile, a, b })));
  return sides.map(({ tile, a, b }) => ({ tile, partners: sides.filter((s) => apart(a, s.b) < 1e-3 && apart(b, s.a) < 1e-3).map((s) => s.tile) }));
}

function sheetCount(tiles: readonly PatternTile[]): number {
  const sheet = tiles.map((_, i) => i);
  for (const { tile, partners } of matches(tiles, "flat")) {
    for (const other of partners) {
      const [from, to] = [sheet[tile]!, sheet[other]!];
      sheet.forEach((s, i) => { if (s === from) sheet[i] = to; });
    }
  }
  return new Set(sheet).size;
}

const onLine = ([a, b]: readonly (readonly number[])[], p: readonly number[]): number => {
  const t = a!.reduce((sum, v, k) => sum + (p[k]! - v) * (b![k]! - v), 0) / apart(a!, b!) ** 2;
  return apart(a!.map((v, k) => v + t * (b![k]! - v)), p) < 1e-3 ? t * apart(a!, b!) : NaN;
};

/** Folded sides that lie on one another only part way */
function partMatches(tiles: readonly PatternTile[]): number {
  const sides = tiles.flatMap((t) => sidesOf<Vec3>(t.folded));
  let count = 0;
  for (const side of sides) for (const other of sides) {
    const [from, to] = [onLine(side, other[1]), onLine(side, other[0])];
    if (!(from < to)) continue;
    const length = apart(side[0], side[1]);
    const shared = Math.min(to, length) - Math.max(from, 0);
    if (shared > 1e-3 && (Math.abs(from) > 1e-3 || Math.abs(to - length) > 1e-3)) count++;
  }
  return count;
}

function overlaps(tiles: readonly PatternTile[]): number {
  const pieces = tiles.map(({ flat }) => triangulate(flat).map((t) => t.map((i) => flat[i]!)));
  return pieces.flatMap((mine, i) => pieces.slice(i + 1).filter((theirs) => mine.some((p) => theirs.some((q) => convexOverlap(p, q))))).length;
}

function expectSound(tiles: readonly PatternTile[]): void {
  for (const { flat, folded } of tiles) {
    expect(folded).toHaveLength(flat.length);
    flat.forEach((p, i) => flat.forEach((q, j) => expect(Math.abs(apart(p, q) - apart(folded[i]!, folded[j]!))).toBeLessThan(1e-5)));
    // simple and anticlockwise, or this throws
    expect(triangulate(flat).length).toBeGreaterThan(0);
  }
  expect(overlaps(tiles)).toBe(0);
  expect(partMatches(tiles)).toBe(0);
}

const CONVEX = ["cube", "pyramid", "hex-pyramid", "house", "church"];

/** Whether the pattern is cut along the outline kiri's stages give the mesh, at so many mm per unit of it */
function expectKirisSheet(pattern: readonly PatternTile[], mesh: TriMesh, scale = 1): void {
  const sheet = kiriStages(mesh);
  const [left, low] = [Math.min(...sheet.flat.map((p) => p.x)), Math.min(...sheet.flat.map((p) => p.y))];
  const at = (v: number): Vec2 => [5 + (sheet.flat[v]!.x - left) * scale, 5 + (sheet.flat[v]!.y - low) * scale];
  const want = buildTopology(sheet).edges.filter((e) => e.faces.length === 1).map((e): [Vec2, Vec2] => [at(e.a), at(e.b)]);
  const sides = pattern.flatMap((t) => sidesOf<Vec2>(t.flat));
  const cut = sides.filter((_, i) => matches(pattern, "flat")[i]!.partners.length === 0);
  expect(cut).toHaveLength(want.length);
  for (const [a, b] of want) {
    expect(cut.some(([p, q]) => (apart(p, a) + apart(q, b) < 1e-5) || (apart(p, b) + apart(q, a) < 1e-5)), `${a} to ${b}`).toBe(true);
  }
}

/** The mesh a surface may have come from: its triangles in another order, in inches and turned over */
function fileOf(name: string): { mesh: TriMesh; file: PolyMesh } {
  const { vertices, faces } = trianglesOf(SURFACES[name]!);
  const mesh: TriMesh = { vertices: vertices.map(({ x, y, z }) => ({ x: y / 25.4, y: x / 25.4, z: -z / 25.4 })), faces: [...faces].reverse() };
  return { mesh, file: { vertices: mesh.vertices.map(({ x, y, z }): Vec3 => [x, y, z]), faces: mesh.faces } };
}

describe("cutAndFold", () => {
  it.each(CONVEX)("cuts and lays out the %s as kiri does", (name) => {
    expectKirisSheet(cutAndFold(SURFACES[name]!).pattern, trianglesOf(SURFACES[name]!));
  });

  it.each(CONVEX)("gives the file of the %s the sheet of kiri, in mm", (name) => {
    const surface = SURFACES[name]!;
    const { mesh, file } = fileOf(name);
    const { pattern } = cutAndFold(surface, file);
    expectSound(pattern);
    expect(pattern).toHaveLength(surface.length);
    expectKirisSheet(pattern, mesh, 25.4);
    expect(volume(pattern) / volume(surface)).toBeCloseTo(1, 6);
  });

  it("makes one plain tile of a flat face that the file has in many triangles", () => {
    const n = 5;
    const file: { vertices: Vec3[]; faces: number[][] } = { vertices: [], faces: [] };
    for (const { folded: [a, b, , d] } of SURFACES.cube!) for (let i = 0; i < n * n; i++) {
      const at = (u: number, v: number): Vec3 => a!.map((x, k) => x + (u / n) * (b![k]! - x) + (v / n) * (d![k]! - x)) as unknown as Vec3;
      const [u, v, first] = [i % n, Math.floor(i / n), file.vertices.length];
      file.vertices.push(at(u, v), at(u + 1, v), at(u + 1, v + 1), at(u, v + 1));
      file.faces.push([first, first + 1, first + 2], [first, first + 2, first + 3]);
    }
    const { pattern, notes } = cutAndFold(SURFACES.cube!, file);
    expectSound(pattern);
    expect(pattern.map((t) => t.flat.length)).toEqual([4, 4, 4, 4, 4, 4]);
    expect(notes).toEqual([]);
  });

  it("keeps to the surface where a face of the mesh is not quite flat, as a rigid tile is", () => {
    const nudged = (by: number) => ({
      vertices: SURFACES.cube!.flatMap((t, i) => t.folded.map(([x, y, z], k): Vec3 => [x, y, i === 0 && k === 0 ? z + by : z])),
      faces: SURFACES.cube!.map((_, i) => [0, 1, 2, 3].map((k) => 4 * i + k)).reverse(),
    });
    const surface = cutAndFold(SURFACES.cube!).pattern;
    expect(cutAndFold(SURFACES.cube!, nudged(0)).pattern).not.toEqual(surface);
    expect(cutAndFold(SURFACES.cube!, nudged(0.003)).pattern).toEqual(surface);
  });

  it("keeps to the surface where the mesh has other flat faces", () => {
    const { pattern } = cutAndFold(SURFACES.house!);
    expect(cutAndFold(SURFACES.house!, fileOf("church").file).pattern).toEqual(pattern);
    expect(cutAndFold(SURFACES.house!, { vertices: [], faces: [] }).pattern).toEqual(pattern);
  });

  it.each([...CONVEX, "church-tower", "bat-body"])("makes one sheet of whole tiles that folds into the %s", (name) => {
    const surface = SURFACES[name]!;
    const { pattern, notes } = cutAndFold(surface);
    expectSound(pattern);
    expect(pattern).toHaveLength(surface.length);
    expect(sheetCount(pattern)).toBe(1);
    expect(totalArea(pattern)).toBeCloseTo(totalArea(surface), 3);
    expect(volume(pattern) / volume(surface)).toBeCloseTo(1, 6);
    expect(matches(pattern, "folded").every(({ partners }) => partners.length === 1)).toBe(true);
    expect(notes).toEqual([]);
  });

  it("puts each tile after one it hangs from", () => {
    const { pattern } = cutAndFold(SURFACES["bat-body"]!);
    const hinges = matches(pattern, "flat");
    for (let i = 1; i < pattern.length; i++) {
      expect(hinges.some(({ tile, partners }) => tile === i && partners.some((p) => p < i)), `tile ${i}`).toBe(true);
    }
  });

  it("vents the saddle roof and says how much is lost", () => {
    const surface = SURFACES["saddle-roof"]!;
    const { pattern, notes } = cutAndFold(surface);
    expectSound(pattern);
    expect(sheetCount(pattern)).toBe(1);
    const lost = totalArea(surface) - totalArea(pattern);
    expect(lost).toBeGreaterThan(1);
    expect(notes[0]).toBe(`vents removed ${((100 * lost) / totalArea(surface)).toFixed(1)}% of the surface`);
  });

  it("lays separate pieces side by side", () => {
    const surface = SURFACES.sheriff!;
    const { pattern } = cutAndFold(surface);
    expectSound(pattern);
    expect(sheetCount(pattern)).toBe(6);
    expect(totalArea(pattern)).toBeCloseTo(totalArea(surface), 3);
  });

  it("leaves two flat tiles round a hole apart", () => {
    // a square frame, its top in two parts as the core makes them
    const top: Vec2[][] = [
      [[0, 0], [30, 0], [30, 10], [20, 10], [10, 10], [10, 20], [0, 20]],
      [[30, 10], [30, 30], [0, 30], [0, 20], [10, 20], [20, 20], [20, 10]],
    ];
    const frame = top.map((flat): PatternTile => ({ flat, folded: flat.map(([x, y]): Vec3 => [x, y, 0]) }));
    const { pattern } = cutAndFold(frame);
    expect(pattern).toHaveLength(2);
    expect(pattern.map((t) => area(t.flat))).toEqual([expect.closeTo(area(top[0]!), 6), expect.closeTo(area(top[1]!), 6)]);
    for (const { flat } of pattern) expect(triangulate(flat)).toHaveLength(flat.length - 2);
  });

  it("keeps the outside up when the first tile has corners behind its first side", () => {
    const flat: Vec2[] = [[16, 0], [24, 30], [-2, 9], [-34, 16], [-23, -11], [-3, -12], [5, -6]];
    const { pattern } = cutAndFold([{ flat, folded: flat.map(([x, y]): Vec3 => [x, 0, y]) }]);
    expectSound(pattern);
    expect(area(pattern[0]!.flat)).toBeCloseTo(area(flat), 6);
  });

  it("splits a side where a vent ends on its partner, and nowhere else", () => {
    const { pattern } = cutAndFold(SURFACES["notched-prism"]!);
    expectSound(pattern);
    pattern.forEach(({ flat, folded }, i) => flat.forEach((p, k) => {
      const line = [flat.at(k - 1)!, flat[(k + 1) % flat.length]!];
      if (Number.isNaN(onLine(line, p))) return;
      expect(pattern.some((t, j) => j !== i && t.folded.some((q) => apart(q, folded[k]!) < 1e-3)), `corner ${k} of tile ${i}`).toBe(true);
    }));
  });

  it("tells the two sides of a thin plate apart, also beside its vents", () => {
    const [n, thick] = [7, 2];
    const outline: Vec2[] = [[41, 8], [7, 35], [-11, 14], [-30, 4], [-14, -15], [-6, -27], [38, -23]];
    const under = [...outline].reverse();
    const plate: PatternTile[] = [
      { flat: outline, folded: outline.map(([x, y]): Vec3 => [x, y, thick]) },
      { flat: under.map(([x, y]): Vec2 => [-x, y]), folded: under.map(([x, y]): Vec3 => [x, y, 0]) },
      ...sidesOf(outline).map(([a, b]): PatternTile => ({
        flat: [[0, 0], [apart(a, b), 0], [apart(a, b), thick], [0, thick]], folded: [[...a, 0], [...b, 0], [...b, thick], [...a, thick]],
      })),
    ];
    // a middle of a triangle on one side is often deeper inside one on the other side
    const top = [[2, 3, 4], [5, 6, 0], [1, 2, 4], [1, 4, 5], [0, 1, 5]];
    const bottom = [[0, 1, 2], [4, 5, 6], [4, 6, 0], [2, 3, 4], [0, 2, 4]].map(([a, b, c]) => [a! + n, c! + n, b! + n]);
    const rim = outline.flatMap((_, i) => { const j = (i + 1) % n; return [[i + n, j + n, j], [i + n, j, i]]; });
    const { pattern, notes } = cutAndFold(plate, { vertices: [thick, 0].flatMap((z) => outline.map(([x, y]): Vec3 => [x, y, z])), faces: [...top, ...bottom, ...rim] });
    expectSound(pattern);
    expect(pattern).toHaveLength(2 + n);
    expect(notes).toEqual(["vents removed 0.9% of the surface"]);
  });

  it("says how many tiles the vents took away whole", () => {
    const { pattern, notes } = cutAndFold(SURFACES["t-prism"]!);
    expectSound(pattern);
    expect(pattern).toHaveLength(8);
    expect(notes).toEqual(["vents removed 11% of the surface, 2 of 10 tiles"]);
  });

  it.each(["l-prism", "box-on-box", "saddle-roof"])("loses no more of the %s than kiri", (name) => {
    const { pattern } = cutAndFold(SURFACES[name]!);
    expectSound(pattern);
    const mesh = trianglesOf(SURFACES[name]!);
    const { flat, faces } = kiriStages(mesh);
    const kiri = faces.reduce((sum, face) => sum + area(face.map((v): Vec2 => [flat[v]!.x, flat[v]!.y])), 0);
    expect(totalArea(pattern)).toBeGreaterThan(kiri - 1e-3);
  });

  it("loses the same whatever the rounding, though many cuts of the L are equally long", () => {
    for (const nudge of [1e-9, -2e-9, 3e-9]) {
      const nudged = SURFACES["l-prism"]!.map(({ flat, folded }): PatternTile => ({
        flat, folded: folded.map(([x, y, z]): Vec3 => [x + nudge * Math.sin(x + 2 * y), y + nudge * Math.sin(y + 3 * z), z + nudge * Math.sin(z + x)]),
      }));
      expect(cutAndFold(nudged).notes).toEqual(["vents removed 9.5% of the surface"]);
    }
  });

  it("leaves no tile hanging by a thread", () => {
    expectSound(cutAndFold(SURFACES.thread!).pattern);
  });

  it.each(["t-prism", "plus-prism"])("tries other cuts of the %s where the first ones leave no room for vents", (name) => {
    const { pattern } = cutAndFold(SURFACES[name]!);
    expectSound(pattern);
    expect(totalArea(pattern) / totalArea(SURFACES[name]!)).toBeGreaterThan(0.8);
  });

  it("splits tiles only where that saves surface, and says so", () => {
    expect(cutAndFold(SURFACES["l-prism"]!).pattern).toHaveLength(8);
    const { pattern, notes } = cutAndFold(SURFACES["box-on-box"]!);
    expect(pattern.length).toBeGreaterThan(12);
    expect(notes).toEqual(["vents removed 7.1% of the surface", "cuts and vents split 2 tiles"]);
  });

  it.each([
    ["water-tower-12", "vents would remove 90% of the surface"],
    ["no-cuts", "no cuts and vents were found that lay it flat"],
  ])("gives up on %s in plain words", (name, reason) => {
    expect(() => cutAndFold(SURFACES[name]!)).toThrow(new CutAndFoldError(reason));
  });

  it("gives up on faces that do not join into a solid", () => {
    const flat: Vec2[] = [[0, 0], [10, 0], [0, 10]];
    const fins = [[0, 1, 0], [0, 0, 1], [0, -1, 0]].map(([, y, z]): PatternTile => ({ flat, folded: flat.map(([x, d]): Vec3 => [x, d * y!, d * z!]) }));
    expect(() => cutAndFold(fins)).toThrow(new CutAndFoldError("its faces do not join into a clean solid"));
  });
});
