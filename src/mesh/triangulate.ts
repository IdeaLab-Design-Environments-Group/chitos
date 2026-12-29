import type { Vec2 } from "../schema/route-result.js";
import { PipelineError } from "./types.js";

/** mm. Corners this near a line are on it. */
const TOLERANCE = 1e-6;

/** How far p lies left of the line a to b */
const leftOf = (a: Vec2, b: Vec2, p: Vec2): number =>
  ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / Math.hypot(b[0] - a[0], b[1] - a[1]);

/** Cuts an anticlockwise simple polygon into triangles of its corners, those on straight sides too. Clips the thickest ear first. */
export function triangulate(ring: readonly Vec2[]): [number, number, number][] {
  const left = ring.map((_, i) => i);
  const triangles: [number, number, number][] = [];
  while (left.length > 2) {
    const ears = left.map((v, k): [number, number, number] => [left.at(k - 1)!, v, left[(k + 1) % left.length]!]);
    const heights = ears.map((ear) => earHeight(ear, left, ring));
    const best = heights.indexOf(Math.max(...heights));
    if (heights[best]! <= TOLERANCE) throw new PipelineError("mesh", "a face cannot be cut into triangles");
    triangles.push(ears[best]!);
    left.splice(best, 1);
  }
  return triangles;
}

/** Lowest height of the triangle at a corner, 0 if it is no ear */
function earHeight(ear: readonly number[], left: readonly number[], ring: readonly Vec2[]): number {
  const sides = ear.map((v, k): [Vec2, Vec2] => [ring[v]!, ring[ear[(k + 1) % 3]!]!]);
  const height = Math.min(...sides.map(([a, b], k) => leftOf(a, b, ring[ear[(k + 2) % 3]!]!)));
  if (height <= TOLERANCE) return 0;
  const covers = left.some((v) => !ear.includes(v) && sides.every(([a, b]) => leftOf(a, b, ring[v]!) > -TOLERANCE));
  return covers ? 0 : height;
}
