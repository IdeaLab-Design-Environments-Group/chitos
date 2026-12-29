/** Flat polygon tests in mm. Touching counts as inside and as not overlapping. */
import type { Vec2 } from "../schema/route-result.js";

const TOLERANCE = 1e-6;

const edgesOf = (p: readonly Vec2[]): [Vec2, Vec2][] => p.map((a, i) => [a, p[(i + 1) % p.length]!]);

/** Distance of p to the left of the line a to b */
export function leftOf([a, b]: readonly [Vec2, Vec2], p: Vec2): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  return (dx * (p[1] - a[1]) - dy * (p[0] - a[0])) / Math.hypot(dx, dy);
}

export function distanceToEdge([a, b]: readonly [Vec2, Vec2], p: Vec2): number {
  const d: Vec2 = [b[0] - a[0], b[1] - a[1]];
  const t = ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / (d[0] * d[0] + d[1] * d[1]);
  const k = Math.min(1, Math.max(0, t));
  return Math.hypot(p[0] - a[0] - k * d[0], p[1] - a[1] - k * d[1]);
}

export function inPolygon(polygon: readonly Vec2[], p: Vec2): boolean {
  const edges = edgesOf(polygon);
  if (edges.some((e) => distanceToEdge(e, p) < TOLERANCE)) return true;
  const crossings = edges.filter(([a, b]) =>
    a[1] > p[1] !== b[1] > p[1] && p[0] < a[0] + ((p[1] - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
  return crossings.length % 2 === 1;
}

/** Whether an anticlockwise convex shape lies in a simple polygon, which may have notches */
export function insidePolygon(polygon: readonly Vec2[], convex: readonly Vec2[]): boolean {
  return convex.every((p) => inPolygon(polygon, p)) && !edgesOf(polygon).some((e) => entersConvex(e, convex));
}

/** Whether a segment passes through the inside of an anticlockwise convex shape */
function entersConvex([a, b]: readonly [Vec2, Vec2], convex: readonly Vec2[]): boolean {
  let from = 0;
  let to = 1;
  for (const edge of edgesOf(convex)) {
    const start = leftOf(edge, a) - TOLERANCE;
    const end = leftOf(edge, b) - TOLERANCE;
    if (start <= 0 && end <= 0) return false;
    if (start < 0) from = Math.max(from, start / (start - end));
    if (end < 0) to = Math.min(to, start / (start - end));
  }
  return from < to;
}

/** Whether two anticlockwise convex shapes share some area */
export function convexOverlap(p: readonly Vec2[], q: readonly Vec2[]): boolean {
  const apart = (a: readonly Vec2[], b: readonly Vec2[]) =>
    edgesOf(a).some((edge) => b.every((v) => leftOf(edge, v) < TOLERANCE));
  return !apart(p, q) && !apart(q, p);
}

export function area(polygon: readonly Vec2[]): number {
  return Math.abs(edgesOf(polygon).reduce((sum, [a, b]) => sum + a[0] * b[1] - b[0] * a[1], 0)) / 2;
}
