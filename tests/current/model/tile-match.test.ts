import { describe, expect, it } from "vitest";
import type { PatternTile } from "../../../src/model/design.js";
import { applyPose } from "../../../src/model/fold-pose.js";
import type { Tile, Vec2, Vec3 } from "../../../src/model/route-result.js";
import { matchTiles, type Place } from "../../../src/model/tile-match.js";
import { cutAndFold } from "../../../src/pipeline/cut-and-fold.js";
import { triangulate } from "../../../src/pipeline/triangulate.js";
import { SURFACES, tilesOf } from "../fixtures/folded-tiles.js";

const scaled = (pattern: readonly PatternTile[], k: number): PatternTile[] =>
  pattern.map(({ flat, folded }) => ({ flat: flat.map(([x, y]): Vec2 => [k * x, k * y]), folded: folded.map(([x, y, z]): Vec3 => [k * x, k * y, k * z]) }));

/** One place on every triangle of every tile, off its middle, each turned another way */
const placesOn = (tiles: readonly Tile[]): Place[] =>
  tiles.flatMap(({ id, flat }) => triangulate(flat).map((corners, i): Place => {
    const [a, b, c] = corners.map((v) => flat[v]!) as [Vec2, Vec2, Vec2];
    return { tile: id, pos: [0.5 * a[0] + 0.3 * b[0] + 0.2 * c[0], 0.5 * a[1] + 0.3 * b[1] + 0.2 * c[1]], rot: (id * 70 + i * 25) % 360 };
  }));

/** Where a place is on the folded solid: its point, one `reach` ahead of it and one above */
function onSolid(tiles: readonly Tile[], { tile, pos, rot }: Place, reach: number): Vec3[] {
  const angle = (rot * Math.PI) / 180;
  const ahead: Vec2 = [pos[0] + reach * Math.cos(angle), pos[1] + reach * Math.sin(angle)];
  return [applyPose(tiles[tile]!, pos), applyPose(tiles[tile]!, ahead), applyPose(tiles[tile]!, pos, reach)];
}

const apart = (p: Vec3, q: Vec3): number => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);

/** Finds every place again and checks that all distances between them on the solid grew by k. Returns how many are gone. */
function expectSamePlaces(before: readonly Tile[], after: readonly Tile[], k: number): number {
  const match = matchTiles(before, after)!;
  const found = placesOn(before).map((place) => ({ place, now: match.find(place) }));
  const kept = found.flatMap(({ place, now }) => (now ? [{ was: onSolid(before, place, 5), is: onSolid(after, now, 5 * k) }] : []));
  expect(kept.length).toBeGreaterThan(0);
  const [was, is] = [kept.flatMap((p) => p.was), kept.flatMap((p) => p.is)];
  was.forEach((p, i) => was.forEach((q, j) => expect(Math.abs(k * apart(p, q) - apart(is[i]!, is[j]!))).toBeLessThan(0.01)));
  return found.length - kept.length;
}

describe("matchTiles", () => {
  it.each(["cube", "pyramid", "house", "church", "church-tower", "bat-body"])("finds every place of the %s after a new cut and size", (name) => {
    const before = tilesOf(SURFACES[name]!);
    const after = tilesOf(cutAndFold(scaled(SURFACES[name]!, 9 / 7)).pattern);
    expect(expectSamePlaces(before, after, 9 / 7)).toBe(0);
    expect(matchTiles(before, after)!.sameTiles).toBe(false);
  });

  it.each(["notched-prism", "saddle-roof", "box-on-box"])("loses only what the vents of the %s took", (name) => {
    const before = tilesOf(SURFACES[name]!);
    const after = tilesOf(cutAndFold(SURFACES[name]!).pattern);
    const gone = expectSamePlaces(before, after, 1);
    expect(gone).toBeGreaterThan(0);
    expect(gone).toBeLessThan(placesOn(before).length / 2);
  });

  it("knows tiles that only grew, moved and turned", () => {
    const before = tilesOf(SURFACES.church!);
    const after = tilesOf(scaled(SURFACES.church!, 2).map(({ flat, folded }) => ({ flat: flat.map(([x, y]): Vec2 => [50 - y, x]), folded })));
    expect(expectSamePlaces(before, after, 2)).toBe(0);
    expect(matchTiles(before, after)!.sameTiles).toBe(true);
  });

  it("matches no other solid", () => {
    expect(matchTiles(tilesOf(SURFACES.church!), tilesOf(SURFACES.cube!))).toBeNull();
    expect(matchTiles(tilesOf(SURFACES.cube!), tilesOf(SURFACES.pyramid!))).toBeNull();
  });
});
