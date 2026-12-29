import { distance, hypot, lerp } from "../geometry/vec3.js";
import type { CutMesh } from "./cut-edges.js";
import { cross2, layFlat, overlaps } from "./flat-layout.js";
import { cornerAngle, hasCorner, piecesAcross, sidesAcross, type Topology } from "./mesh.js";
import { boundaryNeighbours, clearLength, extendLip, followLip, insideRing, slitDepths } from "./slit-lips.js";
import { PipelineError, type Triangle, type Vec2, type Vec3 } from "./types.js";

const FULL_TURN = 2 * Math.PI;
/** Angle not worth a vent, or a sliver of a face (rad) */
const NO_ANGLE = 1e-7;
/** Angle a vent may miss (rad) */
const LOOSE_ANGLE = 1e-6;
/** Points this near are one */
const SAME = 1e-6;

type Side = [number, number];

/** A cut mesh that vents are taken out of. Faces that are gone are null. */
interface Sheet {
  vertices: Vec3[];
  origVertex: number[];
  faces: (Triangle | null)[];
  origFace: number[];
  /** Where the vertices lie before any vent opens, null if the cuts alone do not make the sheet flat */
  flat: Vec2[] | null;
}

/** The wedge a vent takes at a vertex, between the ways to `first` and `last` */
interface Wedge {
  apex: number;
  first: number;
  last: number;
  /** Sides of the wedge away from the vertex */
  far: Side[];
}

/** The outline of a vent: its corners from the apex along either side, the last side going on without end */
type Lips = [Vec2[], Vec2[]];

const copyOf = (s: Sheet): Sheet => ({
  vertices: [...s.vertices], origVertex: [...s.origVertex], faces: [...s.faces], origFace: [...s.origFace], flat: s.flat && [...s.flat],
});

const facesLeft = (s: Sheet): Triangle[] => s.faces.filter((face) => face !== null);

const hasSide = (face: Triangle | null, a: number, b: number): face is Triangle => face !== null && hasCorner(face, a) && hasCorner(face, b);

const keyOf = (a: number, b: number): number => Math.min(a, b) * 2 ** 26 + Math.max(a, b);

const withVertex = (face: Triangle, from: number, to: number): Triangle => face.map((v) => (v === from ? to : v)) as Triangle;

/**
 * Takes a wedge out at every saddle, where the angles add up to more than a full turn, so that a full turn is left.
 * The wedge goes on to the edge of the sheet, as the sheet lies double there.
 * Of the places for it the one with the least overlap is taken. Throws if there is none.
 */
export function cutVents(topo: Topology, cut: Uint8Array, bare: CutMesh, saddles: readonly number[], checkTime: () => void): CutMesh {
  const copies = new Map(saddles.map((v): [number, number[]] => [v, []]));
  bare.origVertex.forEach((v, copy) => copies.get(v)?.push(copy));
  let sheet: Sheet = { ...bare, flat: flatOrNull(bare) };
  const lips = lipFinder(topo, cut, sheet);
  // deepest first: a vent absorbs the saddles along its slit, so they can't have a vent yet
  const depths = slitDepths(topo, cut);
  const order = [...saddles].sort((a, b) => (depths.get(b) ?? 0) - (depths.get(a) ?? 0) || a - b);
  const vented: number[] = [];
  for (const v of order) {
    if (!topo.vertexEdges[v]!.some((e) => cut[e])) throw new PipelineError("unfold", `no cut reaches the saddle ${v}`);
    const angles = anglesAt(sheet, copies.get(v)!);
    const excess = [...angles.values()].reduce((sum, a) => sum + a, 0) - FULL_TURN;
    if (excess <= NO_ANGLE) continue;

    const places = [...angles].sort(([, a], [, b]) => b - a).flatMap(([apex]) => {
      const fan = fanAt(sheet, apex);
      return [{ apex, fan, back: false }, { apex, fan: [...fan].reverse(), back: true }];
    });
    /** Every saddle so far has its full turn and the sheet is in one piece */
    const sound = (trial: Sheet): boolean => {
      const left = anglesAt(trial, vented.flatMap((s) => copies.get(s)!));
      const full = vented.every((s) => copies.get(s)!.reduce((sum, c) => sum + left.get(c)!, 0) > FULL_TURN - LOOSE_ANGLE);
      return full && piecesAcross(sidesAcross(facesLeft(trial), trial.vertices.length)).length === 1;
    };
    const best = (toEdge: boolean): Sheet | null => {
      let [found, least]: [Sheet | null, number] = [null, Infinity];
      for (const { apex, fan, back } of places) {
        const trial = copyOf(sheet);
        const wedge = takeWedge(trial, apex, fan, back, excess);
        if (!wedge) continue;
        if (!trial.flat) {
          if (sound(trial)) return trial;
          continue;
        }
        if (toEdge && !clearOutward(trial, wedge, lips, 8 * topo.faces.length, checkTime)) continue;
        const count = overlaps(trial.flat, facesLeft(trial), least - 1).length;
        if (count >= least || !sound(trial)) continue;
        [found, least] = [trial, count];
        if (count === 0) break;
      }
      return found;
    };
    const next = best(true) ?? best(false);
    if (!next) throw new PipelineError("unfold", `no place for a vent of ${excess.toFixed(4)} rad at vertex ${v}`);
    sheet = next;
    vented.push(v);
  }
  return { ...withoutStrays(sheet), vents: vented };
}

function flatOrNull({ vertices, faces }: CutMesh): Vec2[] | null {
  try {
    return layFlat(vertices, faces);
  } catch (err) {
    if (err instanceof PipelineError) return null;
    throw err;
  }
}

/** Sum of the angles of the faces at each of the vertices */
function anglesAt({ vertices, faces }: Sheet, at: readonly number[]): Map<number, number> {
  const sums = new Map(at.map((v) => [v, 0]));
  for (const face of faces) {
    if (face === null) continue;
    for (let k = 0; k < 3; k++) {
      const sum = sums.get(face[k]!);
      if (sum !== undefined) sums.set(face[k]!, sum + cornerAngle(vertices[face[k]!]!, vertices[face[(k + 1) % 3]!]!, vertices[face[(k + 2) % 3]!]!));
    }
  }
  return sums;
}

/** Faces at a vertex in order round it, from one with an open side if there is one */
function fanAt({ faces }: Sheet, apex: number): number[] {
  const left = new Set<number>();
  faces.forEach((face, f) => { if (face?.includes(apex)) left.add(f); });
  const beside = (f: number, v: number): number | undefined => [...left].find((g) => g !== f && faces[g]!.includes(v));
  const ends = (f: number): number[] => faces[f]!.filter((v) => v !== apex);
  const fan: number[] = [];
  let at: number | undefined = [...left].find((f) => ends(f).some((v) => beside(f, v) === undefined)) ?? [...left][0];
  while (at !== undefined) {
    const f: number = at;
    fan.push(f);
    at = ends(f).map((v) => beside(f, v)).find((g) => g !== undefined);
    left.delete(f);
  }
  return fan;
}

/** Adds the point a share t of the way from vertex a to b. */
function pointBetween(s: Sheet, a: number, b: number, t: number): number {
  s.vertices.push(lerp(s.vertices[a]!, s.vertices[b]!, t));
  s.origVertex.push(-1);
  if (s.flat) {
    const [p, q] = [s.flat[a]!, s.flat[b]!];
    s.flat.push({ x: p.x + t * (q.x - p.x), y: p.y + t * (q.y - p.y) });
  }
  return s.vertices.length - 1;
}

function addFace(s: Sheet, face: Triangle, from: number): void {
  s.faces.push(face);
  s.origFace.push(s.origFace[from]!);
}

/** Splits the face beyond the side a to b, if there is one, at the new vertex on that side. */
function splitBeyond(s: Sheet, a: number, b: number, at: number, except: number): void {
  const f = s.faces.findIndex((face, i) => i !== except && hasSide(face, a, b));
  if (f === -1 || s.faces[f]!.includes(at)) return;
  const face = s.faces[f]!;
  const third = face.find((v) => v !== a && v !== b)!;
  const [from, to] = face[(face.indexOf(a) + 1) % 3] === b ? [a, b] : [b, a];
  s.faces[f] = [from, at, third];
  addFace(s, [at, to, third], f);
}

/** Removes faces round the apex, the last one in part, until `angle` is gone. Null if there is not enough. */
function takeWedge(s: Sheet, apex: number, fan: readonly number[], back: boolean, angle: number): Wedge | null {
  const wedge: Wedge = { apex, first: -1, last: -1, far: [] };
  let left = angle;
  for (let i = 0; i < fan.length && left > 0; i++) {
    const f = fan[i]!;
    const face = s.faces[f]!;
    const others = face.filter((v) => v !== apex);
    // which end comes first is as kiri has it, also where that is not the one beside the face before
    const near = i > 1 || fan.length === 1 ? (back ? Math.max(...others) : Math.min(...others))
      : others.find((v) => !s.faces[fan[1]!]!.includes(v)) ?? others[0]!;
    const next = others.find((v) => v !== near)!;
    if (i === 0) wedge.first = near;
    const [p, q, r] = [s.vertices[apex]!, s.vertices[near]!, s.vertices[next]!];
    const here = cornerAngle(p, q, r);
    if (left >= here - NO_ANGLE) {
      s.faces[f] = null;
      left = left - here < NO_ANGLE ? 0 : left - here;
      wedge.last = next;
      wedge.far.push([near, next]);
      continue;
    }
    const along = (distance(p, q) * Math.sin(left)) / Math.sin(cornerAngle(q, p, r) + left);
    const share = along / distance(q, r);
    if (!(share > 0 && share < 1)) throw new PipelineError("unfold", `a vent at vertex ${apex} would split a face at ${share}`);
    const middle = pointBetween(s, near, next, share);
    s.faces[f] = withVertex(face, near, middle);
    splitBeyond(s, near, next, middle, f);
    wedge.last = middle;
    wedge.far.push([near, middle]);
    left = 0;
  }
  return left <= LOOSE_ANGLE ? wedge : null;
}

/** Finds the outline of the vent that goes on from a wedge: a cone, or along the slit it lies on where that bends */
function lipFinder(topo: Topology, cut: Uint8Array, bare: Sheet): (s: Sheet, wedge: Wedge) => Lips {
  const neighbours = boundaryNeighbours(facesLeft(bare), bare.vertices.length);
  const cutsAt = (v: number): number => topo.vertexEdges[v]!.filter((e) => cut[e]).length;
  return ({ flat, origVertex }, { apex, first, last }) => {
    const at = flat!;
    const cone: Lips = [[at[apex]!, at[first]!], [at[apex]!, at[last]!]];
    const beside = neighbours[apex]!;
    const opposite = beside.find((v) => v !== first);
    if (beside.length !== 2 || !beside.includes(first) || opposite === undefined || cutsAt(origVertex[apex]!) !== 1) return cone;
    if (origVertex[first] !== origVertex[opposite]) return cone;
    const [p, q, r] = [at[apex]!, at[last]!, at[opposite]!];
    const [ux, uy, vx, vy] = [q.x - p.x, q.y - p.y, r.x - p.x, r.y - p.y];
    if (Math.abs(cross2(ux, uy, vx, vy)) > 1e-6 * hypot(ux, uy) * hypot(vx, vy) || ux * vx + uy * vy <= 0) return cone;
    const passes = (v: number): boolean => origVertex[v]! >= 0 && !topo.boundaryVertices.has(origVertex[v]!) && cutsAt(origVertex[v]!) === 2;
    const bent = [first, opposite].map((start) => followLip(at, neighbours, apex, start, passes)) as Lips;
    return bent.every((lip) => lip.length === 2) ? cone : bent;
  };
}

/** Makes q a corner of every face it lies in. */
function insertPoint(s: Sheet, q: Vec2): void {
  const flat = s.flat!;
  for (let f = 0; f < s.faces.length; f++) {
    const face = s.faces[f]!;
    if (face === null || face.some((v) => hypot(flat[v]!.x - q.x, flat[v]!.y - q.y) < SAME)) continue;
    const [a, b, c] = face.map((v) => flat[v]!) as [Vec2, Vec2, Vec2];
    const area = cross2(b.x - a.x, b.y - a.y, c.x - a.x, c.y - a.y);
    if (Math.abs(area) < 1e-12) continue;
    const toA = cross2(b.x - q.x, b.y - q.y, c.x - q.x, c.y - q.y) / area;
    const toB = cross2(c.x - q.x, c.y - q.y, a.x - q.x, a.y - q.y) / area;
    const shares = [toA, toB, 1 - toA - toB];
    if (shares.some((t) => t < -1e-9)) continue;
    const none = shares.findIndex((t) => t < 1e-9);
    if (none !== -1) {
      const [third, u, w] = [face[none]!, face[(none + 1) % 3]!, face[(none + 2) % 3]!];
      const middle = pointBetween(s, u, w, shares[(none + 2) % 3]!);
      s.faces[f] = [third, u, middle];
      addFace(s, [third, middle, w], f);
      splitBeyond(s, u, w, middle, f);
      continue;
    }
    const mix = (axis: "x" | "y" | "z"): number => face.reduce((sum, v, k) => sum + shares[k]! * s.vertices[v]![axis], 0);
    const middle = s.vertices.push({ x: mix("x"), y: mix("y"), z: mix("z") }) - 1;
    s.origVertex.push(-1);
    flat.push(q);
    s.faces[f] = [face[0], face[1], middle];
    addFace(s, [face[1], face[2], middle], f);
    addFace(s, [face[2], face[0], middle], f);
  }
}

/** Removes what lies in the way of a wedge out to the edge of the sheet. False if that takes more than `most` steps. */
function clearOutward(s: Sheet, wedge: Wedge, lipsOf: ReturnType<typeof lipFinder>, most: number, checkTime: () => void): boolean {
  const flat = s.flat!;
  const lips = lipsOf(s, wedge);
  const segments = lips.flatMap((lip) => lip.slice(1).map((to, i) => ({ from: lip[i]!, to, endless: i + 2 === lip.length })));
  const cone = segments.length === 2;
  if (!cone) for (const q of lips[1].slice(1, -1)) insertPoint(s, q);

  const ends = cone ? [] : lips.map((lip) => extendLip(lip, clearLength(flat)));
  const ring = [...lips[0], ...ends, ...lips[1].slice(1).reverse()];
  const apex = lips[0][0]!;
  const [ray1, ray2] = lips.map((lip) => ({ x: lip[1]!.x - apex.x, y: lip[1]!.y - apex.y })) as [Vec2, Vec2];
  const turn = Math.sign(cross2(ray1.x, ray1.y, ray2.x, ray2.y)) || 1;
  /** 1 on the side of the vent, −1 on the other, 0 on the ray */
  const sideOf = (ray: Vec2, p: Vec2): number => {
    const away = cross2(ray.x, ray.y, p.x - apex.x, p.y - apex.y) * turn;
    const slack = 1e-9 * (hypot(ray.x, ray.y) * hypot(p.x - apex.x, p.y - apex.y) + 1e-12);
    return away > slack ? 1 : away < -slack ? -1 : 0;
  };
  const inside = (p: Vec2): boolean => (cone ? sideOf(ray1, p) >= 0 && sideOf(ray2, p) <= 0 : insideRing(ring, p));
  /** How far along from vertex u to v a side of the vent crosses, null if it does not or only at an end */
  const crossing = ({ from, to, endless }: (typeof segments)[number], u: number, v: number): number | null => {
    const [p, q] = [flat[u]!, flat[v]!];
    const [ex, ey, dx, dy] = [q.x - p.x, q.y - p.y, to.x - from.x, to.y - from.y];
    const det = cross2(ex, ey, -dx, -dy);
    if (Math.abs(det) < 1e-15) return null;
    const [wx, wy] = [from.x - p.x, from.y - p.y];
    const t = cross2(wx, wy, -dx, -dy) / det;
    const along = cross2(ex, ey, wx, wy) / det;
    const end = Math.min(0.5, SAME / hypot(ex, ey));
    return t < end || t > 1 - end || along <= 0 || (!endless && along > 1) ? null : t;
  };
  const crossings = (x: number, y: number, third: number): [number | null, number | null] => {
    if (cone) {
      const segment = segments[sideOf(ray1, flat[third]!) < 0 ? 0 : 1]!;
      return [crossing(segment, x, third), crossing(segment, y, third)];
    }
    const found = segments.map((segment): [number | null, number | null] => [crossing(segment, x, third), crossing(segment, y, third)]);
    return found.find((pair) => pair.every((t) => t !== null)) ?? found.find((pair) => pair.some((t) => t !== null)) ?? [null, null];
  };
  const splits = new Map<number, { at: number; vertex: number }[]>();
  const split = (u: number, v: number, t: number): number => {
    const key = keyOf(u, v);
    const at = u < v ? t : 1 - t;
    const size = distance(s.vertices[u]!, s.vertices[v]!);
    const known = splits.get(key) ?? [];
    const same = known.find((k) => Math.abs(k.at - at) * size < SAME);
    if (same) return same.vertex;
    const vertex = pointBetween(s, u, v, t);
    splits.set(key, [...known, { at, vertex }]);
    return vertex;
  };

  const seen = new Set<number>();
  const queue: Side[] = [];
  const push = (a: number, b: number): void => {
    const key = keyOf(a, b);
    if (seen.has(key)) return;
    seen.add(key);
    queue.push([a, b]);
  };
  for (const [a, b] of wedge.far) push(a, b);
  for (let step = 0; queue.length > 0; step++) {
    if (step >= Math.max(64, most)) return false;
    checkTime();
    const [x, y] = queue.pop()!;
    for (let f = 0; f < s.faces.length; f++) {
      const face = s.faces[f]!;
      if (!hasSide(face, x, y)) continue;
      const third = face.find((v) => v !== x && v !== y)!;
      if (inside(flat[third]!)) {
        s.faces[f] = null;
        push(x, third);
        push(third, y);
        continue;
      }
      // a face without area has nothing to split off, and would be split for ever
      const [ex, ey] = [flat[y]!.x - flat[x]!.x, flat[y]!.y - flat[x]!.y];
      const [fx, fy] = [flat[third]!.x - flat[x]!.x, flat[third]!.y - flat[x]!.y];
      if (Math.abs(cross2(ex, ey, fx, fy)) <= 1e-9 * hypot(ex, ey) * hypot(fx, fy)) continue;
      // what is on the far side of the vent stays: the corner at `third`, or more where the vent starts at x or y
      const [atX, atY] = crossings(x, y, third);
      const newX = atX === null ? x : split(x, third, atX);
      const newY = atY === null ? y : split(y, third, atY);
      if (newX === x && newY === y) continue;
      s.faces[f] = withVertex(withVertex(face, x, newX), y, newY);
      if (newX !== x) splitBeyond(s, x, third, newX, f);
      if (newY !== y) splitBeyond(s, y, third, newY, f);
      if (newX !== x) push(x, newX);
      if (newY !== y) push(y, newY);
    }
  }
  return true;
}

function withoutStrays(s: Sheet): Omit<CutMesh, "vents"> {
  const faces = facesLeft(s);
  const used = new Set(faces.flat());
  const idOf = new Map<number, number>();
  const vertices = s.vertices.filter((_, v) => used.has(v) && idOf.set(v, idOf.size));
  return {
    vertices,
    faces: faces.map((face) => face.map((v) => idOf.get(v)!) as Triangle),
    origVertex: s.origVertex.filter((_, v) => used.has(v)),
    origFace: s.origFace.filter((_, f) => s.faces[f] !== null),
  };
}
