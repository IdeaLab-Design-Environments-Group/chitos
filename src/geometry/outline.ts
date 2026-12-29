import type { Vec2 } from "../schema/route-result.js";

/** Each side of a closed outline as its two ends */
export const sidesOf = <T>(outline: readonly T[]): [T, T][] => outline.map((a, i) => [a, outline[(i + 1) % outline.length]!]);

export const distance = (a: Vec2, b: Vec2): number => Math.hypot(b[0] - a[0], b[1] - a[1]);

/** The point a share of the way from a to b */
export const between = (a: Vec2, b: Vec2, share: number): Vec2 => [a[0] + share * (b[0] - a[0]), a[1] + share * (b[1] - a[1])];

/** The point `along` a direction from another, and `left` of it */
export const offsetBy = ([x, y]: Vec2, [dx, dy]: Vec2, along: number, left: number): Vec2 =>
  [x + dx * along - dy * left, y + dy * along + dx * left];

/** Mean of the corners */
export const middleOf = (points: readonly Vec2[]): Vec2 =>
  [points.reduce((sum, p) => sum + p[0], 0) / points.length, points.reduce((sum, p) => sum + p[1], 0) / points.length];

/** From a point to an outline, below zero inside it */
export function signedDistance([x, y]: Vec2, outline: readonly Vec2[]): number {
  let [least, offX, offY] = [Infinity, Infinity, 0];
  let inside = false;
  let a = outline[outline.length - 1]!;
  for (const b of outline) {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const t = Math.min(1, Math.max(0, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1)));
    const u = x - a[0] - t * dx;
    const v = y - a[1] - t * dy;
    if (u * u + v * v < least) [least, offX, offY] = [u * u + v * v, u, v];
    if (a[1] > y !== b[1] > y && x < a[0] + ((y - a[1]) / dy) * dx) inside = !inside;
    a = b;
  }
  return (inside ? -1 : 1) * Math.hypot(offX, offY);
}
