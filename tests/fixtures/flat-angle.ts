import type { Triangle, Vec2 } from "../../src/mesh/types.js";

/** Sum of the angles of flat faces at some of their corners (rad) */
export function flatAngleAt(flat: readonly Vec2[], faces: readonly Triangle[], at: Iterable<number>): number {
  const wanted = new Set(at);
  return faces.flatMap((face) => face.map((v, k): number => {
    if (!wanted.has(v)) return 0;
    const [p, q, r] = [flat[v]!, flat[face[(k + 1) % 3]!]!, flat[face[(k + 2) % 3]!]!];
    const [ux, uy, vx, vy] = [q.x - p.x, q.y - p.y, r.x - p.x, r.y - p.y];
    return Math.atan2(Math.abs(ux * vy - uy * vx), ux * vx + uy * vy);
  })).reduce((a, b) => a + b, 0);
}
