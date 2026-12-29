import type { Vec2, Vec3 } from "../schema/route-result.js";

/** Each side of a closed outline as its two ends */
export const sidesOf = <T>(outline: readonly T[]): [T, T][] => outline.map((a, i) => [a, outline[(i + 1) % outline.length]!]);

export const distance = (a: Vec2, b: Vec2): number => Math.hypot(b[0] - a[0], b[1] - a[1]);

/** The point a share of the way from a to b */
export const between = <P extends Vec2 | Vec3>(a: P, b: P, share: number): P => a.map((v, k) => v + share * (b[k]! - v)) as unknown as P;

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

/** The one ring round some faces, or null if they have a hole or touch themselves */
export function outlineOf(rings: readonly (readonly number[])[]): number[] | null {
  const sides = rings.flatMap(sidesOf<number>);
  const inside = new Set(sides.map(([a, b]) => `${a} ${b}`));
  const rim = sides.filter(([a, b]) => !inside.has(`${b} ${a}`));
  const next = new Map(rim);
  if (next.size !== rim.length || rim.length < 3) return null;
  const start = rim[0]![0];
  const out = [start];
  for (let v = next.get(start); v !== start; v = next.get(v)) {
    if (v === undefined || out.length > rim.length) return null;
    out.push(v);
  }
  return out.length === rim.length ? out : null;
}
