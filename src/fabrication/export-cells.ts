import { inPolygon } from "../geometry/polygon.js";
import type { Vec2 } from "../schema/route-result.js";

/** A patch between outlines, in anticlockwise triangles */
export interface Cell {
  /** Per outline, whether the patch lies in it */
  inside: readonly boolean[];
  triangles: readonly (readonly [Vec2, Vec2, Vec2])[];
}

/** One side of the patches, with the cell on each side of a to b, null outside every outline */
export interface CellEdge {
  a: Vec2;
  b: Vec2;
  left: number | null;
  right: number | null;
}

/** Corners sit on this grid per mm: exact in the 32-bit floats of an STL, and every turn test is exact on it */
const GRID = 1024;
const MAX_PASSES = 20;

type Edge = readonly [number, number];
type Triple = readonly [number, number, number];

/** Twice the area of a, b, c; above zero when they turn left */
const turn = (a: Vec2, b: Vec2, c: Vec2): number => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
const apart = (a: Vec2, b: Vec2): number => Math.hypot(b[0] - a[0], b[1] - a[1]);
const inBox = (p: Vec2, a: Vec2, b: Vec2): boolean =>
  p[0] >= Math.min(a[0], b[0]) && p[0] <= Math.max(a[0], b[0]) && p[1] >= Math.min(a[1], b[1]) && p[1] <= Math.max(a[1], b[1]);

export const toGrid = (v: number): number => Math.round(v * GRID) / GRID;

/** Cuts the plane along closed outlines, which may cross, into triangles that share whole sides */
export function splitIntoCells(outlines: readonly (readonly Vec2[])[]): { cells: Cell[]; edges: CellEdge[] } {
  const points: Vec2[] = [];
  const known = new Map<string, number>();
  const vertex = (x: number, y: number): number => {
    const at: Vec2 = [Math.round(x), Math.round(y)];
    const key = at.join();
    if (!known.has(key)) known.set(key, points.push(at) - 1);
    return known.get(key)!;
  };
  const loops = outlines.map((outline) => outline.map(([x, y]) => vertex(x * GRID, y * GRID)));
  const sides = splitCrossings(loops.flatMap((loop) => loop.map((v, i): Edge => [v, loop[(i + 1) % loop.length]!])), points, vertex);
  const { rings, leftOf } = traceRings(sides, points);
  const { faces, faceOf } = nestRings(rings, points);

  const onGrid = (v: number): Vec2 => [points[v]![0] / GRID, points[v]![1] / GRID];
  const shapes = loops.map((loop) => loop.map((v) => points[v]!));
  const cells = faces.map((face): Cell => {
    const triangles = triangulate(face.outline, face.holes, points);
    const middle = largestMiddle(triangles, points);
    return {
      inside: shapes.map((shape) => inPolygon(shape, middle)),
      triangles: triangles.map(([a, b, c]) => [onGrid(a), onGrid(b), onGrid(c)] as const),
    };
  });
  const cellAt = (a: number, b: number): number | null => faceOf[leftOf.get(`${a},${b}`)!]!;
  return { cells, edges: sides.map(([a, b]) => ({ a: onGrid(a), b: onGrid(b), left: cellAt(a, b), right: cellAt(b, a) })) };
}

/** The same lines as edges that meet only at their ends, each once */
function splitCrossings(edges: Edge[], points: readonly Vec2[], vertex: (x: number, y: number) => number): Edge[] {
  let current = distinct(edges);
  // rounding a crossing to the grid can move an edge onto another corner, so look again
  for (let pass = 0; pass < MAX_PASSES; pass++) {
    const cuts = current.map((): number[] => []);
    current.forEach((e, i) => {
      for (let j = i + 1; j < current.length; j++) cutPair(e, current[j]!, cuts[i]!, cuts[j]!, points, vertex);
    });
    if (cuts.every((c) => c.length === 0)) return current;
    current = distinct(current.flatMap(([a, b], i) => {
      const along = [a, ...cuts[i]!.sort((p, q) => apart(points[a]!, points[p]!) - apart(points[a]!, points[q]!)), b];
      return along.slice(1).map((v, k): Edge => [along[k]!, v]);
    }));
  }
  throw new Error("the outlines cross too often to be cut apart");
}

function distinct(edges: readonly Edge[]): Edge[] {
  const byEnds = new Map<string, Edge>();
  for (const [a, b] of edges) if (a !== b) byEnds.set(a < b ? `${a},${b}` : `${b},${a}`, [a, b]);
  return [...byEnds.values()];
}

/** Adds the points where two edges have to be cut */
function cutPair(
  [a, b]: Edge, [c, d]: Edge, cutsAB: number[], cutsCD: number[], points: readonly Vec2[], vertex: (x: number, y: number) => number,
): void {
  const [p, q, u, v] = [points[a]!, points[b]!, points[c]!, points[d]!];
  if (Math.max(p[0], q[0]) < Math.min(u[0], v[0]) || Math.max(u[0], v[0]) < Math.min(p[0], q[0])) return;
  if (Math.max(p[1], q[1]) < Math.min(u[1], v[1]) || Math.max(u[1], v[1]) < Math.min(p[1], q[1])) return;
  const [uSide, vSide, pSide, qSide] = [turn(p, q, u), turn(p, q, v), turn(u, v, p), turn(u, v, q)];
  if (uSide === 0 && c !== a && c !== b && inBox(u, p, q)) cutsAB.push(c);
  if (vSide === 0 && d !== a && d !== b && inBox(v, p, q)) cutsAB.push(d);
  if (pSide === 0 && a !== c && a !== d && inBox(p, u, v)) cutsCD.push(a);
  if (qSide === 0 && b !== c && b !== d && inBox(q, u, v)) cutsCD.push(b);
  if (uSide * vSide >= 0 || pSide * qSide >= 0) return;
  const t = pSide / (pSide - qSide);
  const x = vertex(p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1]));
  if (x !== a && x !== b) cutsAB.push(x);
  if (x !== c && x !== d) cutsCD.push(x);
}

interface Ring {
  corners: number[];
  /** Below zero when the ring runs round the outside of a group of edges */
  area: number;
}

/** Walks every edge both ways with its patch on the left */
function traceRings(edges: readonly Edge[], points: readonly Vec2[]): { rings: Ring[]; leftOf: Map<string, number> } {
  const around = new Map<number, number[]>();
  for (const [a, b] of edges) for (const [from, to] of [[a, b], [b, a]] as const) {
    around.set(from, [...(around.get(from) ?? []), to]);
  }
  for (const [v, ends] of around) {
    const angle = (w: number): number => Math.atan2(points[w]![1] - points[v]![1], points[w]![0] - points[v]![0]);
    ends.sort((p, q) => angle(p) - angle(q));
  }
  const rings: Ring[] = [];
  const leftOf = new Map<string, number>();
  for (const [a, b] of edges) for (const start of [[a, b], [b, a]] as const) {
    if (leftOf.has(start.join())) continue;
    const corners: number[] = [];
    let [from, to] = start as [number, number];
    let area = 0;
    while (!leftOf.has(`${from},${to}`)) {
      leftOf.set(`${from},${to}`, rings.length);
      corners.push(from);
      area += points[from]![0] * points[to]![1] - points[to]![0] * points[from]![1];
      const ends = around.get(to)!;
      const next = ends[(ends.indexOf(from) + ends.length - 1) % ends.length]!;
      [from, to] = [to, next];
    }
    rings.push({ corners, area });
  }
  return { rings, leftOf };
}

interface Face {
  outline: number[];
  holes: number[][];
}

/** Puts each ring round a group of edges into the smallest patch that holds it */
function nestRings(rings: readonly Ring[], points: readonly Vec2[]): { faces: Face[]; faceOf: (number | null)[] } {
  const outer = rings.map((_, i) => i).filter((i) => rings[i]!.area > 0).sort((i, j) => rings[i]!.area - rings[j]!.area);
  const faces = outer.map((i): Face => ({ outline: rings[i]!.corners, holes: [] }));
  const faceOf = rings.map(({ corners, area }, i): number | null => {
    if (area > 0) return outer.indexOf(i);
    const [v] = corners;
    const holder = faces.findIndex(({ outline }) => !outline.includes(v!) && inPolygon(outline.map((w) => points[w]!), points[v!]!));
    if (holder < 0) return null;
    faces[holder]!.holes.push(corners);
    return holder;
  });
  return { faces, faceOf };
}

function largestMiddle(triangles: readonly Triple[], points: readonly Vec2[]): Vec2 {
  const size = ([a, b, c]: Triple): number => turn(points[a]!, points[b]!, points[c]!);
  const corners = triangles.reduce((best, t) => (size(t) > size(best) ? t : best)).map((v) => points[v]!);
  return [corners.reduce((s, p) => s + p[0], 0) / 3, corners.reduce((s, p) => s + p[1], 0) / 3];
}

/** Clips ears off an outline whose holes are joined to it by bridges. Every corner is used, also those on a straight side. */
function triangulate(outline: readonly number[], holes: readonly (readonly number[])[], points: readonly Vec2[]): Triple[] {
  const at = (v: number): Vec2 => points[v]!;
  const ring = bridgeHoles(outline, holes, points);
  const out: Triple[] = [];
  let k = 0;
  let tried = 0;
  while (ring.length > 3) {
    const n = ring.length;
    if (tried++ > n) throw new Error("a patch of the tile cannot be cut into triangles");
    const [a, b, c] = [ring[(k + n - 1) % n]!, ring[k % n]!, ring[(k + 1) % n]!];
    const [p, q, r] = [at(a), at(b), at(c)];
    const blocked = (v: number): boolean => {
      if (v === a || v === b || v === c) return false;
      return turn(p, q, at(v)) >= 0 && turn(q, r, at(v)) >= 0 && turn(r, p, at(v)) >= 0;
    };
    if (turn(p, q, r) <= 0 || ring.some(blocked)) {
      k = (k + 1) % n;
      continue;
    }
    out.push([a, b, c]);
    ring.splice(k % n, 1);
    // step on, so that the triangles do not all fan out from one corner
    k = (k + 1) % ring.length;
    tried = 0;
  }
  out.push([ring[0]!, ring[1]!, ring[2]!]);
  return out;
}

function bridgeHoles(outline: readonly number[], holes: readonly (readonly number[])[], points: readonly Vec2[]): number[] {
  const at = (v: number): Vec2 => points[v]!;
  const rightmost = (hole: readonly number[]): number => hole.reduce((best, v) => (at(v)[0] > at(best)[0] ? v : best));
  const waiting = [...holes].sort((g, h) => at(rightmost(h))[0] - at(rightmost(g))[0]);
  let ring = [...outline];
  waiting.forEach((hole, h) => {
    const from = rightmost(hole);
    const walls = [ring, ...waiting.slice(h)].flatMap((loop) => loop.map((v, i): Edge => [v, loop[(i + 1) % loop.length]!]));
    const candidates = ring.map((_, i) => i).sort((i, j) => apart(at(from), at(ring[i]!)) - apart(at(from), at(ring[j]!)));
    const i = candidates.find((k) => {
      const n = ring.length;
      return opensTowards(at(ring[(k + n - 1) % n]!), at(ring[k]!), at(ring[(k + 1) % n]!), at(from))
        && !walls.some((wall) => touches(from, ring[k]!, wall, points));
    });
    if (i === undefined) throw new Error("a hole in the tile cannot be reached from its outline");
    const first = hole.indexOf(from);
    ring = [...ring.slice(0, i + 1), ...hole.slice(first), ...hole.slice(0, first + 1), ...ring.slice(i)];
  });
  return ring;
}

/** Whether `to` lies inside the corner before-corner-after of an anticlockwise ring */
function opensTowards(before: Vec2, corner: Vec2, after: Vec2, to: Vec2): boolean {
  const [leftOfAfter, leftOfBefore] = [turn(corner, after, to) > 0, turn(before, corner, to) > 0];
  return turn(before, corner, after) > 0 ? leftOfAfter && leftOfBefore : leftOfAfter || leftOfBefore;
}

/** Whether the line between two corners meets an edge that starts at neither */
function touches(from: number, to: number, [c, d]: Edge, points: readonly Vec2[]): boolean {
  if (c === from || d === from || c === to || d === to) return false;
  const [p, q, u, v] = [points[from]!, points[to]!, points[c]!, points[d]!];
  const [uSide, vSide, pSide, qSide] = [turn(p, q, u), turn(p, q, v), turn(u, v, p), turn(u, v, q)];
  if (uSide * vSide < 0 && pSide * qSide < 0) return true;
  return (uSide === 0 && inBox(u, p, q)) || (vSide === 0 && inBox(v, p, q)) || (pSide === 0 && inBox(p, u, v)) || (qSide === 0 && inBox(q, u, v));
}
