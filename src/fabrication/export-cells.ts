import { distance, sidesOf } from "../geometry/outline.js";
import { inPolygon } from "../geometry/polygon.js";
import type { Vec2 } from "../schema/route-result.js";

type Triangle = readonly [Vec2, Vec2, Vec2];

/** A patch between outlines, in anticlockwise triangles */
export interface Cell {
  /** Per outline, whether the patch lies in it */
  inside: readonly boolean[];
  triangles: readonly Triangle[];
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
/** More than any corner's height on the grid, so that x * ROW + y tells corners apart */
const ROW = 2 ** 26;
const MAX_PASSES = 20;

type Edge = readonly [Vec2, Vec2];
/** The corner at a place on the grid, always the same object, so corners compare by identity */
type CornerAt = (x: number, y: number) => Vec2;

/** Twice the area of a, b, c; above zero when they turn left */
const turn = (a: Vec2, b: Vec2, c: Vec2): number => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
/** Whether a corner lies on an edge, ends included */
const isOn = (p: Vec2, [a, b]: Edge): boolean =>
  turn(a, b, p) === 0 && p[0] >= Math.min(a[0], b[0]) && p[0] <= Math.max(a[0], b[0]) && p[1] >= Math.min(a[1], b[1]) && p[1] <= Math.max(a[1], b[1]);

/** Share of the way along p-q where it crosses the middle of u-v, or null */
function crossing([p, q]: Edge, [u, v]: Edge): number | null {
  const [pSide, qSide] = [turn(u, v, p), turn(u, v, q)];
  return pSide * qSide < 0 && turn(p, q, u) * turn(p, q, v) < 0 ? pSide / (pSide - qSide) : null;
}

export const toGrid = (v: number): number => Math.round(v * GRID) / GRID;

/** Cuts the plane along closed outlines, which may cross, into triangles that share whole sides. Equal corners are one object. */
export function splitIntoCells(outlines: readonly (readonly Vec2[])[]): { cells: Cell[]; edges: CellEdge[] } {
  const corners = new Map<number, Vec2>();
  const cornerAt: CornerAt = (x, y) => {
    const at: Vec2 = [Math.round(x), Math.round(y)];
    const key = at[0] * ROW + at[1];
    if (!corners.has(key)) corners.set(key, at);
    return corners.get(key)!;
  };
  const loops = outlines.map((outline) => outline.map(([x, y]) => cornerAt(x * GRID, y * GRID)));
  const { rings, sides } = traceRings(splitCrossings(loops.flatMap(sidesOf), cornerAt));

  const inMm = new Map([...corners.values()].map((p): Edge => [p, [p[0] / GRID, p[1] / GRID]]));
  const mm = (p: Vec2): Vec2 => inMm.get(p)!;
  const cells = nestRings(rings).map((patch): Cell => {
    const triangles = triangulate(patch);
    const middle = largestMiddle(triangles);
    return {
      inside: loops.map((loop) => inPolygon(loop, middle)),
      triangles: triangles.map(([a, b, c]) => [mm(a), mm(b), mm(c)]),
    };
  });
  return { cells, edges: sides.map(({ from, to, ring, back }) => ({ a: mm(from), b: mm(to), left: ring!.cell, right: back.ring!.cell })) };
}

/** The same lines as edges that meet only at their ends, each once */
function splitCrossings(edges: Edge[], cornerAt: CornerAt): Edge[] {
  let current = distinct(edges);
  // rounding a crossing to the grid can move an edge onto another corner, so look again
  for (let pass = 0; pass < MAX_PASSES; pass++) {
    const cuts = findCuts(current, cornerAt);
    if (cuts.every((c) => c.length === 0)) return current;
    current = distinct(current.flatMap(([a, b], i) => {
      const along = [a, ...cuts[i]!.sort((p, q) => distance(a, p) - distance(a, q)), b];
      return along.slice(1).map((p, k): Edge => [along[k]!, p]);
    }));
  }
  throw new Error("the outlines cross too often to be cut apart");
}

function distinct(edges: readonly Edge[]): Edge[] {
  const byEnds = new Map<string, Edge>();
  for (const [a, b] of edges) {
    if (a !== b) byEnds.set((a[0] - b[0] || a[1] - b[1]) < 0 ? `${a},${b}` : `${b},${a}`, [a, b]);
  }
  return [...byEnds.values()];
}

/** Per edge, the points where it has to be cut */
function findCuts(edges: readonly Edge[], cornerAt: CornerAt): Vec2[][] {
  const cuts = edges.map((): Vec2[] => []);
  const spans = edges.map(([[ax], [bx]], i) => ({ i, from: Math.min(ax, bx), to: Math.max(ax, bx) })).sort((s, t) => s.from - t.from);
  spans.forEach(({ i, to }, s) => {
    for (let k = s + 1; k < spans.length && spans[k]!.from <= to; k++) {
      const { i: j } = spans[k]!;
      const [first, second] = [Math.min(i, j), Math.max(i, j)];
      cutPair(edges[first]!, edges[second]!, cuts[first]!, cuts[second]!, cornerAt);
    }
  });
  return cuts;
}

function cutPair(pq: Edge, uv: Edge, cutsPQ: Vec2[], cutsUV: Vec2[], cornerAt: CornerAt): void {
  const [[p, q], [u, v]] = [pq, uv];
  if (Math.max(p[1], q[1]) < Math.min(u[1], v[1]) || Math.max(u[1], v[1]) < Math.min(p[1], q[1])) return;
  cutsPQ.push(...uv.filter((c) => c !== p && c !== q && isOn(c, pq)));
  cutsUV.push(...pq.filter((c) => c !== u && c !== v && isOn(c, uv)));
  const t = crossing(pq, uv);
  if (t === null) return;
  const x = cornerAt(p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1]));
  if (x !== p && x !== q) cutsPQ.push(x);
  if (x !== u && x !== v) cutsUV.push(x);
}

interface Ring {
  corners: Vec2[];
  /** Below zero when the ring runs round the outside of a group of edges */
  area: number;
  /** The patch it bounds, null outside every outline */
  cell: number | null;
  /** Rings in that patch round other groups, on the patch's own outline */
  holes: (readonly Vec2[])[];
}

/** An edge walked one way, with the ring on its left */
interface Side {
  from: Vec2;
  to: Vec2;
  back: Side;
  ring: Ring | null;
}

/** Walks every edge both ways with its patch on the left. `sides` has each edge once. */
function traceRings(edges: readonly Edge[]): { rings: Ring[]; sides: Side[] } {
  const sides = edges.map(([from, to]) => {
    const there = { from, to, ring: null } as unknown as Side;
    there.back = { from: to, to: from, back: there, ring: null };
    return there;
  });
  const both = sides.flatMap((side) => [side, side.back]);
  const leaving = new Map<Vec2, Side[]>();
  for (const side of both) {
    const others = leaving.get(side.from);
    if (others) others.push(side);
    else leaving.set(side.from, [side]);
  }
  const angle = ({ from, to }: Side): number => Math.atan2(to[1] - from[1], to[0] - from[0]);
  for (const around of leaving.values()) around.sort((s, t) => angle(s) - angle(t));

  const rings: Ring[] = [];
  for (const start of both) {
    if (start.ring) continue;
    const ring: Ring = { corners: [], area: 0, cell: null, holes: [] };
    for (let side = start; !side.ring;) {
      const { from, to, back } = side;
      side.ring = ring;
      ring.corners.push(from);
      ring.area += from[0] * to[1] - to[0] * from[1];
      const around = leaving.get(to)!;
      side = around.at(around.indexOf(back) - 1)!;
    }
    rings.push(ring);
  }
  return { rings, sides };
}

/** Finds the patches, and puts each ring round a group of edges into the smallest one that holds it */
function nestRings(rings: readonly Ring[]): Ring[] {
  const patches = rings.filter((r) => r.area > 0).sort((r, s) => r.area - s.area);
  patches.forEach((patch, i) => { patch.cell = i; });
  for (const ring of rings) {
    if (ring.area > 0) continue;
    const corner = ring.corners[0]!;
    const holder = patches.find(({ corners }) => !corners.includes(corner) && inPolygon(corners, corner));
    if (!holder) continue;
    holder.holes.push(ring.corners);
    ring.cell = holder.cell;
  }
  return patches;
}

function largestMiddle(triangles: readonly Triangle[]): Vec2 {
  const [a, b, c] = triangles.reduce((best, t) => (turn(...t) > turn(...best) ? t : best));
  return [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3];
}

/** Clips ears off an outline whose holes are joined to it by bridges. Every corner is used, also those on a straight side. */
function triangulate({ corners, holes }: Ring): Triangle[] {
  const ring = bridgeHoles(corners, holes);
  const out: Triangle[] = [];
  let k = 0;
  let tried = 0;
  while (ring.length > 3) {
    const n = ring.length;
    if (tried++ > n) throw new Error("a patch of the tile cannot be cut into triangles");
    const [a, b, c] = [ring[(k + n - 1) % n]!, ring[k]!, ring[(k + 1) % n]!];
    const blocked = (p: Vec2): boolean =>
      turn(a, b, p) >= 0 && turn(b, c, p) >= 0 && turn(c, a, p) >= 0 && p !== a && p !== b && p !== c;
    if (turn(a, b, c) <= 0 || ring.some(blocked)) {
      k = (k + 1) % n;
      continue;
    }
    out.push([a, b, c]);
    ring.splice(k, 1);
    // step on, so that the triangles do not all fan out from one corner
    k = (k + 1) % ring.length;
    tried = 0;
  }
  out.push([ring[0]!, ring[1]!, ring[2]!]);
  return out;
}

function bridgeHoles(outline: readonly Vec2[], holes: readonly (readonly Vec2[])[]): Vec2[] {
  const rightmost = (hole: readonly Vec2[]): Vec2 => hole.reduce((best, p) => (p[0] > best[0] ? p : best));
  const waiting = [...holes].sort((g, h) => rightmost(h)[0] - rightmost(g)[0]);
  let ring = [...outline];
  waiting.forEach((hole, h) => {
    const from = rightmost(hole);
    const loops = [ring, ...waiting.slice(h)];
    const isClear = (p: Vec2): boolean => !loops.some((loop) => loop.some((u, k) => touches([from, p], [u, loop[(k + 1) % loop.length]!])));
    const n = ring.length;
    const nearest = ring.map((p, k) => ({ p, k, away: distance(from, p) })).sort((g, h) => g.away - h.away);
    const i = nearest.find(({ p, k }) =>
      opensTowards(ring[(k + n - 1) % n]!, p, ring[(k + 1) % n]!, from) && isClear(p))?.k;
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
function touches(pq: Edge, uv: Edge): boolean {
  if (uv.some((c) => pq.includes(c))) return false;
  return crossing(pq, uv) !== null || uv.some((c) => isOn(c, pq)) || pq.some((c) => isOn(c, uv));
}
