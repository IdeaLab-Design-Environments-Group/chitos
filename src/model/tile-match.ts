import type { DesignPart } from "./design.js";
import { applyPose, flatPoint } from "./fold-pose.js";
import { inPolygon } from "./polygon.js";
import type { Tile, Vec2, Vec3 } from "./route-result.js";

/** mm on the folded solid */
const NEAR = 0.05;

export type Place = Pick<DesignPart, "tile" | "pos" | "rot">;

export interface TileMatch {
  /** The same place of the solid on the new tiles, or null where it is gone */
  find(place: Place): Place | null;
  /** Every tile keeps its number and its corners */
  sameTiles: boolean;
}

type Move = (p: Vec3) => Vec3;

/** Matches two tilings of one solid, of any size and cut, by their folded poses. Null if most corners differ. */
export function matchTiles(before: readonly Tile[], after: readonly Tile[]): TileMatch | null {
  const move = solidMove(before, after);
  if (!move) return null;
  const find = ({ tile, pos, rot }: Place): Place | null => {
    const from = before.find((t) => t.id === tile);
    if (!from) return null;
    const [here, ahead, above] = [applyPose(from, pos), applyPose(from, [pos[0] + 1, pos[1]]), applyPose(from, pos, 1)].map(move) as [Vec3, Vec3, Vec3];
    for (const to of after) {
      const [x, y, height] = flatPoint(to, here);
      const [ux, uy, up] = flatPoint(to, above);
      const level = Math.abs(height) < NEAR && up > height && Math.hypot(ux - x, uy - y) < NEAR;
      if (!level || !inPolygon(to.flat, [x, y])) continue;
      const [ax, ay] = flatPoint(to, ahead);
      return { tile: to.id, pos: [x, y], rot: oneTurn(rot + (Math.atan2(ay - y, ax - x) * 180) / Math.PI) };
    }
    return null;
  };
  const sameTiles = before.length === after.length && before.every(({ folded }, i) => {
    const now = after[i]!.folded;
    return folded.length === now.length && folded.every((p, k) => near(move(p), now[k]!));
  });
  return { find, sameTiles };
}

/** The move, with a change of size, that takes most corners of one folded solid to corners of the other */
function solidMove(before: readonly Tile[], after: readonly Tile[]): Move | null {
  const corners = distinct(before.flatMap((t) => t.folded));
  const goals = distinct(after.flatMap((t) => t.folded));
  let best: Move | null = null;
  let most = corners.length / 2;
  for (const from of before) for (const to of after) for (let first = 0; first < to.flat.length; first++) {
    const fit = similarity(from.flat, [...to.flat.slice(first), ...to.flat.slice(0, first)]);
    if (!fit) continue;
    const move: Move = (p) => {
      const [x, y, height] = flatPoint(from, p);
      return applyPose(to, fit.apply([x, y]), height * fit.scale);
    };
    const found = corners.filter((p) => { const now = move(p); return goals.some((q) => near(now, q)); }).length;
    if (found === corners.length) return move;
    if (found > most) [best, most] = [move, found];
  }
  return best;
}

/** The turn, scale and shift taking one polygon to another corner by corner, if there is one */
function similarity(from: readonly Vec2[], to: readonly Vec2[]): { apply: (p: Vec2) => Vec2; scale: number } | null {
  if (from.length !== to.length) return null;
  const [a, b] = [from[0]!, from[1]!];
  const [c, d] = [to[0]!, to[1]!];
  const [ux, uy, vx, vy] = [b[0] - a[0], b[1] - a[1], d[0] - c[0], d[1] - c[1]];
  const lengthSquared = ux * ux + uy * uy;
  const re = (vx * ux + vy * uy) / lengthSquared;
  const im = (vy * ux - vx * uy) / lengthSquared;
  const apply = ([x, y]: Vec2): Vec2 => [
    c[0] + re * (x - a[0]) - im * (y - a[1]),
    c[1] + im * (x - a[0]) + re * (y - a[1]),
  ];
  const tolerance = 1e-3 * Math.hypot(vx, vy);
  const same = from.every((p, i) => Math.hypot(apply(p)[0] - to[i]![0], apply(p)[1] - to[i]![1]) < tolerance);
  return same ? { apply, scale: Math.hypot(re, im) } : null;
}

export const oneTurn = (degrees: number): number => ((degrees % 360) + 360) % 360;

const near = (p: Vec3, q: Vec3): boolean => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < NEAR;

const distinct = (points: readonly Vec3[]): Vec3[] => points.filter((p, i) => points.findIndex((q) => near(p, q)) === i);
