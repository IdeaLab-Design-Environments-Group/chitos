import type { Vec3 } from "../../../src/model/route-result.js";

export type Triangles = readonly (readonly [Vec3, Vec3, Vec3])[];

const minus = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Edges that are not used exactly once each way, which leaves a solid open or inside out */
export function looseEdges(triangles: Triangles): string[] {
  const uses = new Map<string, number>();
  for (const t of triangles) t.forEach((a, i) => {
    const key = `${a}|${t[(i + 1) % 3]}`;
    uses.set(key, (uses.get(key) ?? 0) + 1);
  });
  return [...uses].filter(([key, n]) => n !== 1 || uses.get(key.split("|").reverse().join("|")) !== 1).map(([key]) => key);
}

/** Above zero when the triangles face outwards */
export function volume(triangles: Triangles): number {
  return triangles.reduce((sum, [a, b, c]) => sum + dot(a, cross(b, c)) / 6, 0);
}

/** Smallest area of any triangle */
export function leastArea(triangles: Triangles): number {
  return Math.min(...triangles.map(([a, b, c]) => Math.hypot(...cross(minus(b, a), minus(c, a))) / 2));
}

// skew to every wall, so that the ray never runs along one
const RAY: Vec3 = [0.3713, 0.2291, 0.8997];

export function contains(triangles: Triangles, p: Vec3): boolean {
  let hits = 0;
  for (const [a, b, c] of triangles) {
    const [u, v] = [minus(b, a), minus(c, a)];
    const h = cross(RAY, v);
    const det = dot(u, h);
    if (Math.abs(det) < 1e-12) continue;
    const s = minus(p, a);
    const x = dot(s, h) / det;
    const q = cross(s, u);
    const y = dot(RAY, q) / det;
    if (x >= 0 && y >= 0 && x + y <= 1 && dot(v, q) / det > 0) hits++;
  }
  return hits % 2 === 1;
}

/** Points spread over the surface, moved `depth` into the solid */
export function pointsUnderSurface(triangles: Triangles, depth: number, spacing: number): Vec3[] {
  return triangles.flatMap(([a, b, c]) => {
    const [u, v] = [minus(b, a), minus(c, a)];
    const n = cross(u, v);
    const size = Math.hypot(...n);
    const steps = Math.min(40, Math.ceil(Math.max(Math.hypot(...u), Math.hypot(...v), Math.hypot(...minus(c, b))) / spacing));
    const out: Vec3[] = [];
    for (let i = 0; i < steps; i++) for (let j = 0; i + j < steps; j++) {
      const [s, t] = [(i + 1 / 3) / steps, (j + 1 / 3) / steps];
      out.push([0, 1, 2].map((k) => a[k]! + s * u[k]! + t * v[k]! - (depth * n[k]!) / size) as unknown as Vec3);
    }
    return out;
  });
}
