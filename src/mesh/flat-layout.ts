import { distance, hypot, type Vec3 } from "../geometry/vec3.js";
import { faceOf, hasCorner, sidesAcross } from "./mesh.js";
import { PipelineError, type Triangle, type Vec2 } from "./types.js";

/** By how much two ways of laying a point may disagree: a share of the edge there, and of the whole extent */
const OFF_EDGE = 1e-5;
const OFF_EXTENT = 1e-9;
/** Triangles shrink by this share before they are tested, so that neighbours do not overlap */
const SHRINK = 1e-6;

export const cross2 = (ax: number, ay: number, bx: number, by: number): number => ax * by - ay * bx;

/** Lays faces that hang together in the plane, breadth first from the first one. Throws if they do not close up there. */
export function layFlat(vertices: readonly Vec3[], faces: readonly Triangle[]): Vec2[] {
  const across = sidesAcross(faces, vertices.length);
  const flat: Vec2[] = vertices.map(() => ({ x: 0, y: 0 }));
  const placed = new Uint8Array(vertices.length);
  const slack = OFF_EXTENT * extentOf(vertices, faces);

  /** Where a face's third corner c lies, to the right of a to b as faces run anticlockwise. The face before may be too thin to tell its side. */
  const beside = (a: number, b: number, c: number): Vec2 => {
    const [p, q] = [flat[a]!, flat[b]!];
    const size = hypot(q.x - p.x, q.y - p.y);
    const [toA, toB] = [distance(vertices[a]!, vertices[c]!), distance(vertices[b]!, vertices[c]!)];
    const x = (toA * toA + size * size - toB * toB) / (2 * size);
    const y = Math.sqrt(Math.max(0, toA * toA - x * x));
    const [ux, uy] = [(q.x - p.x) / size, (q.y - p.y) / size];
    return { x: p.x + x * ux + y * uy, y: p.y + x * uy - y * ux };
  };

  const [a, b, c] = faces[0]!;
  flat[b] = { x: distance(vertices[a]!, vertices[b]!), y: 0 };
  const third = beside(a, b, c);
  flat[c] = { x: third.x, y: -third.y };
  placed[a] = placed[b] = placed[c] = 1;
  const reached = new Uint8Array(faces.length);
  reached[0] = 1;
  const queue = [0];
  for (const f of queue) {
    for (let side = 3 * f; side < 3 * f + 3; side++) {
      const other = across[side]!;
      if (other === -1 || reached[faceOf(other)]) continue;
      const [from, to] = [faces[f]![side % 3]!, faces[f]![(side + 1) % 3]!];
      const corner = faces[faceOf(other)]![(other + 2) % 3]!;
      const at = beside(from, to, corner);
      const known = flat[corner]!;
      const size = Math.max(distance(vertices[from]!, vertices[corner]!), distance(vertices[to]!, vertices[corner]!), 1e-12);
      if (!placed[corner]) flat[corner] = at;
      else if (hypot(known.x - at.x, known.y - at.y) > OFF_EDGE * size + slack) throw new PipelineError("unfold", `vertex ${corner} lies at two places`);
      placed[corner] = 1;
      reached[faceOf(other)] = 1;
      queue.push(faceOf(other));
    }
  }
  for (const face of faces) {
    for (let k = 0; k < 3; k++) {
      const [from, to] = [face[k]!, face[(k + 1) % 3]!];
      const size = distance(vertices[from]!, vertices[to]!);
      const laid = hypot(flat[to]!.x - flat[from]!.x, flat[to]!.y - flat[from]!.y);
      if (Math.abs(laid - size) > OFF_EDGE * Math.max(size, 1e-12) + slack) throw new PipelineError("unfold", `edge ${from} to ${to} is ${laid} long, not ${size}`);
    }
  }
  return flat;
}

function extentOf(vertices: readonly Vec3[], faces: readonly Triangle[]): number {
  const [low, high] = [{ x: Infinity, y: Infinity, z: Infinity }, { x: -Infinity, y: -Infinity, z: -Infinity }];
  for (const face of faces) {
    for (const v of face) {
      const { x, y, z } = vertices[v]!;
      if (x < low.x) low.x = x;
      if (y < low.y) low.y = y;
      if (z < low.z) low.z = z;
      if (x > high.x) high.x = x;
      if (y > high.y) high.y = y;
      if (z > high.z) high.z = z;
    }
  }
  return distance(low, high);
}

/** Pairs of faces that overlap and share no corner. Stops at one more than `most`. */
export function overlaps(flat: readonly Vec2[], faces: readonly Triangle[], most = Infinity): [number, number][] {
  const count = faces.length;
  const corners = new Float64Array(6 * count);
  const boxes = new Float64Array(4 * count);
  let sound = true;
  for (let f = 0; f < count; f++) {
    const a = flat[faces[f]![0]]!;
    const b = flat[faces[f]![1]]!;
    const c = flat[faces[f]![2]]!;
    boxes[4 * f] = Math.min(a.x, b.x, c.x);
    boxes[4 * f + 1] = Math.max(a.x, b.x, c.x);
    boxes[4 * f + 2] = Math.min(a.y, b.y, c.y);
    boxes[4 * f + 3] = Math.max(a.y, b.y, c.y);
    sound &&= Number.isFinite(boxes[4 * f]) && Number.isFinite(boxes[4 * f + 1]);
    const x = (a.x + b.x + c.x) / 3;
    const y = (a.y + b.y + c.y) / 3;
    for (let k = 0; k < 3; k++) {
      const p = flat[faces[f]![k]!]!;
      corners[6 * f + 2 * k] = x + (p.x - x) * (1 - SHRINK);
      corners[6 * f + 2 * k + 1] = y + (p.y - y) * (1 - SHRINK);
    }
  }
  const order = Uint32Array.from(faces.keys());
  // points that are no numbers cannot be sorted, then all pairs are tried
  if (sound) order.sort((f, g) => boxes[4 * f]! - boxes[4 * g]!);
  const pairs: [number, number][] = [];
  for (let i = 0; i < count; i++) {
    const f = order[i]!;
    for (let j = i + 1; j < count; j++) {
      const g = order[j]!;
      if (sound && boxes[4 * g]! > boxes[4 * f + 1]!) break;
      if (boxes[4 * f + 1]! < boxes[4 * g]! || boxes[4 * g + 1]! < boxes[4 * f]!) continue;
      if (boxes[4 * f + 3]! < boxes[4 * g + 2]! || boxes[4 * g + 3]! < boxes[4 * f + 2]!) continue;
      if (touch(faces[f]!, faces[g]!) || apart(corners, 6 * f, 6 * g) || apart(corners, 6 * g, 6 * f)) continue;
      pairs.push(f < g ? [f, g] : [g, f]);
      if (pairs.length > most) return pairs;
    }
  }
  return pairs;
}

const touch = (f: Triangle, g: Triangle): boolean => hasCorner(g, f[0]) || hasCorner(g, f[1]) || hasCorner(g, f[2]);

/** Whether a line along a side of the triangle at f has all of the one at g on its other side */
function apart(corners: Float64Array, f: number, g: number): boolean {
  for (let k = 0; k < 6; k += 2) {
    const next = k === 4 ? 0 : k + 2;
    const x = corners[f + k + 1]! - corners[f + next + 1]!;
    const y = corners[f + next]! - corners[f + k]!;
    const f0 = corners[f]! * x + corners[f + 1]! * y;
    const f1 = corners[f + 2]! * x + corners[f + 3]! * y;
    const f2 = corners[f + 4]! * x + corners[f + 5]! * y;
    const g0 = corners[g]! * x + corners[g + 1]! * y;
    const g1 = corners[g + 2]! * x + corners[g + 3]! * y;
    const g2 = corners[g + 4]! * x + corners[g + 5]! * y;
    if (Math.max(f0, f1, f2) < Math.min(g0, g1, g2) || Math.max(g0, g1, g2) < Math.min(f0, f1, f2)) return true;
  }
  return false;
}
