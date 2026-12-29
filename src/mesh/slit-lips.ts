import { cross2 } from "./flat-layout.js";
import { hypot } from "../geometry/vec3.js";
import { sidesAcross, type Topology } from "./mesh.js";
import type { Triangle, Vec2 } from "./types.js";

/** Neighbours of every vertex along the boundary, two where the faces round it are one fan */
export function boundaryNeighbours(faces: readonly Triangle[], vertexCount: number): number[][] {
  const neighbours: number[][] = Array.from({ length: vertexCount }, () => []);
  sidesAcross(faces, vertexCount).forEach((other, side) => {
    if (other !== -1) return;
    const face = faces[Math.floor(side / 3)]!;
    const [from, to] = [face[side % 3]!, face[(side + 1) % 3]!];
    neighbours[from]!.push(to);
    neighbours[to]!.push(from);
  });
  return neighbours;
}

/** Steps along cuts from the boundary to every vertex they reach */
export function slitDepths(topo: Topology, cut: Uint8Array): Map<number, number> {
  const depths = new Map([...topo.boundaryVertices].map((v) => [v, 0]));
  for (const [v, depth] of depths) {
    for (const e of topo.vertexEdges[v]!) {
      const { a, b } = topo.edges[e]!;
      const next = a === v ? b : a;
      if (cut[e] && !depths.has(next)) depths.set(next, depth + 1);
    }
  }
  return depths;
}

/** Corners of one side of a slit, from its end along the boundary for as long as passes() holds */
export function followLip(
  flat: readonly Vec2[],
  neighbours: readonly (readonly number[])[],
  apex: number,
  start: number,
  passes: (vertex: number) => boolean,
): Vec2[] {
  const lip = [flat[apex]!, flat[start]!];
  for (let [before, at] = [apex, start]; lip.length <= flat.length && passes(at);) {
    const next = neighbours[at]!.find((v) => v !== before);
    if (next === undefined) break;
    [before, at] = [at, next];
    const [a, b, c] = [lip.at(-2)!, lip.at(-1)!, flat[at]!];
    const [ux, uy, vx, vy] = [b.x - a.x, b.y - a.y, c.x - b.x, c.y - b.y];
    if (Math.abs(cross2(ux, uy, vx, vy)) <= 1e-9 * hypot(ux, uy) * hypot(vx, vy)) lip.pop();
    lip.push(c);
  }
  return lip;
}

/** A length that carries any point of the layout past all of it */
export function clearLength(flat: readonly Vec2[]): number {
  let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const p of flat) [x0, x1, y0, y1] = [Math.min(x0, p.x), Math.max(x1, p.x), Math.min(y0, p.y), Math.max(y1, p.y)];
  return 4 * hypot(x1 - x0, y1 - y0) + 1;
}

/** The point `by` past a polyline's end */
export function extendLip(lip: readonly Vec2[], by: number): Vec2 {
  const [p, q] = [lip.at(-2)!, lip.at(-1)!];
  const size = hypot(q.x - p.x, q.y - p.y);
  return { x: q.x + ((q.x - p.x) / size) * by, y: q.y + ((q.y - p.y) / size) * by };
}

/** Whether p is in a polygon or on its outline */
export function insideRing(ring: readonly Vec2[], p: Vec2): boolean {
  let odd = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[j]!;
    const [ex, ey, px, py] = [ring[i]!.x - a.x, ring[i]!.y - a.y, p.x - a.x, p.y - a.y];
    const along = (ex * px + ey * py) / (ex * ex + ey * ey);
    if (along >= 0 && along <= 1 && Math.abs(cross2(ex, ey, px, py)) <= 1e-9 * (hypot(ex, ey) * hypot(px, py) + 1e-12)) return true;
    if (a.y > p.y !== ring[i]!.y > p.y && p.x < a.x + (py * ex) / ey) odd = !odd;
  }
  return odd;
}
