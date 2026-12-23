import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { PatternTile } from "../../../src/model/design.js";
import { area, convexOverlap } from "../../../src/model/polygon.js";
import type { Vec2, Vec3 } from "../../../src/model/route-result.js";
import { cutAndFold } from "../../../src/pipeline/cut-and-fold.js";
import { kirigamize } from "../../../src/pipeline/kirigamize.js";
import { triangulate } from "../../../src/pipeline/triangulate.js";
import { PipelineError, type TriMesh } from "../../../src/pipeline/types.js";

/** Folded surfaces as the core returns them for the example models */
const SURFACES = JSON.parse(readFileSync(new URL("../fixtures/surfaces.json", import.meta.url), "utf8")) as Record<string, PatternTile[]>;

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
  tiles[0]!.folded.forEach((p, i) => expect(apart(p, [...tiles[0]!.flat[i]!, 0])).toBeLessThan(1e-6));
}

const CONVEX = ["cube", "pyramid", "hex-pyramid", "house", "church"];

describe("cutAndFold", () => {
  it.each(CONVEX)("cuts and lays out the %s as kirigamize does", (name) => {
    const { sheet } = kirigamize(trianglesOf(SURFACES[name]!), { verify: false });
    const want = sheet.edges.filter((e) => e.faces.length === 1).map((e) => [e.a, e.b].map((v) => [sheet.vertices[v]!.x, sheet.vertices[v]!.y]));
    const { pattern } = cutAndFold(SURFACES[name]!);
    const sides = pattern.flatMap((t) => sidesOf<Vec2>(t.flat));
    const cut = sides.filter((_, i) => matches(pattern, "flat")[i]!.partners.length === 0);
    expect(cut).toHaveLength(want.length);
    for (const [a, b] of want) {
      expect(cut.some(([p, q]) => (apart(p, a!) + apart(q, b!) < 1e-6) || (apart(p, b!) + apart(q, a!) < 1e-6)), `${a} to ${b}`).toBe(true);
    }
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
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain(`${((100 * lost) / totalArea(surface)).toFixed(1)}%`);
    expect(notes[0]).not.toContain("gone");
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

  it("says how many tiles a vent took away whole", () => {
    const { pattern, notes } = cutAndFold(SURFACES["box-on-box"]!);
    expectSound(pattern);
    expect(SURFACES["box-on-box"]).toHaveLength(12);
    expect(pattern).toHaveLength(7);
    expect(notes[0]).toMatch(/at 1 inward corner .*, 5 tiles are gone$/);
  });

  it("gives up when most of the surface would be lost", () => {
    expect(() => cutAndFold(SURFACES["water-tower-12"]!)).toThrow(/90% of the surface/);
  });

  it("gives up when a vent leaves a tile hanging by a thread", () => {
    expect(() => cutAndFold(SURFACES.thread!)).toThrow(/thread/);
  });

  it("throws a PipelineError where the stages find no way", () => {
    expect(() => cutAndFold(SURFACES["water-tower"]!)).toThrow(PipelineError);
  });
});
