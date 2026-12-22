import type { RouteResult, ThreadCable, Vec3 } from "./route-result.js";

/** Printed tile, mm */
export const TILE_THICK = 1.5;
/** Conductor of 22 AWG hookup wire */
export const CORE_RADIUS = 0.35;
/** Insulation taken off each end for soldering, at most this share of a short cable */
const STRIP = 2;
const STRIP_SHARE = 0.3;
/** UL1007 22 AWG and its hole, for a result without sizes */
const CABLE_DIAMETER = 1.57;
const HOLE_DIAMETER = 1.77;
/** Below this the two cables run almost along each other and the lift would never end */
const MIN_CROSSING_SINE = 0.3;

/** Heights of a cable's centre above its tile's inner side */
export interface CableLevels {
  top: number;
  bottom: number;
}

export function cableSizes(params: RouteResult["params"]): { wireRadius: number; holeRadius: number } {
  const diameter = (key: string, fallback: number): number => {
    const value = params[key];
    return typeof value === "number" ? value : fallback;
  };
  return { wireRadius: diameter("cableDiameter", CABLE_DIAMETER) / 2, holeRadius: diameter("holeDiameter", HOLE_DIAMETER) / 2 };
}

export function cableLevels(wireRadius: number): CableLevels {
  return { top: TILE_THICK + wireRadius, bottom: -wireRadius };
}

const apart = (a: Vec3, b: Vec3): number => Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
const between = (a: Vec3, b: Vec3, t: number): Vec3 =>
  [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]), a[2] + t * (b[2] - a[2])];

/** A cable's centreline and, per step, the point it reaches */
function trace(cable: ThreadCable, levels: CableLevels): { path: Vec3[]; reached: Vec3[] } {
  const path: Vec3[] = [];
  let level = levels.top;
  const visit = (pos: readonly [number, number]): Vec3 => {
    const next: Vec3 = [pos[0], pos[1], level];
    const last = path[path.length - 1];
    if (!last || apart(last, next) > 1e-9) path.push(next);
    return next;
  };
  const reached = cable.steps.map((step, i) => {
    if (step.action === "pass") level = level === levels.top ? levels.bottom : levels.top;
    else if (i === 0 || step.action === "lay") {
      level = step.side === "bottom" ? levels.bottom : levels.top;
      if (i > 0) visit(cable.steps[i - 1]!.at.pos);
    }
    return visit(step.at.pos);
  });
  return { path, reached };
}

/** A cable's centreline on its tile: flat x and y, height above the inner side */
export function cablePath(cable: ThreadCable, levels: CableLevels): Vec3[] {
  return trace(cable, levels).path;
}

export function pathLength(path: readonly Vec3[]): number {
  let length = 0;
  for (let i = 1; i < path.length; i++) length += apart(path[i - 1]!, path[i]!);
  return length;
}

/** Length along `path`, the cable's own or a lifted one, at which each step is reached */
export function stepMarks(cable: ThreadCable, levels: CableLevels, path: readonly Vec3[]): number[] {
  let at = 0;
  let length = 0;
  return trace(cable, levels).reached.map((point) => {
    for (; at < path.length - 1 && apart(path[at]!, point) > 1e-9; at++) length += apart(path[at]!, path[at + 1]!);
    return length;
  });
}

/** The part of a path between two lengths along it */
export function slicePath(path: readonly Vec3[], from: number, to: number): Vec3[] {
  if (path.length === 0) return [];
  const out: Vec3[] = from <= 0 ? [path[0]!] : [];
  let start = 0;
  for (let i = 1; i < path.length; i++) {
    const [a, b] = [path[i - 1]!, path[i]!];
    const end = start + apart(a, b);
    if (end > from && start < to) {
      if (out.length === 0) out.push(between(a, b, (from - start) / (end - start)));
      out.push(end <= to ? b : between(a, b, (to - start) / (end - start)));
    }
    start = end;
  }
  return out;
}

/** Which cable a running length over all cables falls in, and how far along it */
export function locate(lengths: readonly number[], run: number): { cable: number; along: number } | null {
  let left = Math.max(0, run);
  for (let i = 0; i < lengths.length; i++) {
    if (left < lengths[i]! - 1e-6 || i === lengths.length - 1) return { cable: i, along: Math.min(left, lengths[i]!) };
    left -= lengths[i]!;
  }
  return null;
}

/** Each bend as a curve of up to `radius`, sampled in `steps` */
export function roundCorners(path: readonly Vec3[], radius: number, steps: number): Vec3[] {
  const out: Vec3[] = [];
  path.forEach((p, i) => {
    const [before, after] = [path[i - 1], path[i + 1]];
    if (!before || !after) {
      out.push(p);
      return;
    }
    const [back, ahead] = [apart(p, before), apart(p, after)];
    // half of each leg at most, so neighbouring curves never overlap
    const r = Math.min(radius, back / 2, ahead / 2);
    const [start, end] = [between(p, before, r / back), between(p, after, r / ahead)];
    if (apart(start, end) > 2 * r * (1 - 1e-9)) {
      out.push(p);
      return;
    }
    for (let k = 0; k <= steps; k++) out.push(between(between(start, p, k / steps), between(p, end, k / steps), k / steps));
  });
  return out;
}

/** Where p-q crosses u-v seen from above: fractions along each and the sine between them */
function crossing(p: Vec3, q: Vec3, u: Vec3, v: Vec3): { t: number; s: number; sine: number } | null {
  const [rx, ry, sx, sy] = [q[0] - p[0], q[1] - p[1], v[0] - u[0], v[1] - u[1]];
  const cross = rx * sy - ry * sx;
  const sine = Math.abs(cross) / (Math.hypot(rx, ry) * Math.hypot(sx, sy));
  if (!(sine > 1e-9)) return null;
  const t = ((u[0] - p[0]) * sy - (u[1] - p[1]) * sx) / cross;
  const s = ((u[0] - p[0]) * ry - (u[1] - p[1]) * rx) / cross;
  // cables that share a pad meet at their ends and do not cross
  return t > 1e-6 && t < 1 - 1e-6 && s >= 0 && s <= 1 ? { t, s, sine } : null;
}

/** Lifts a cable away from the tile over every cable already laid on that side */
export function bumpOver(path: readonly Vec3[], laid: readonly (readonly Vec3[])[], radius: number): Vec3[] {
  const out: Vec3[] = path.slice(0, 1);
  const ramp = 2 * radius;
  for (let i = 1; i < path.length; i++) {
    const [p, q] = [path[i - 1]!, path[i]!];
    const away = Math.sign(p[2]);
    const length = Math.hypot(q[0] - p[0], q[1] - p[1]);
    const bumps: { at: number; half: number; height: number }[] = [];
    for (const other of laid) for (let j = 1; j < other.length; j++) {
      const [u, v] = [other[j - 1]!, other[j]!];
      const hit = crossing(p, q, u, v);
      if (!hit) continue;
      const height = (between(u, v, hit.s)[2] - p[2]) * away + 2 * radius;
      if (height <= 0 || u[2] * away <= 0) continue;
      bumps.push({ at: hit.t * length, half: (2 * radius) / Math.max(hit.sine, MIN_CROSSING_SINE), height });
    }
    const heightAt = (d: number): number =>
      Math.max(0, ...bumps.map((b) => b.height * Math.min(1, Math.max(0, (b.half + ramp - Math.abs(d - b.at)) / ramp))));
    const corners = bumps.flatMap((b) => [-b.half - ramp, -b.half, b.half, b.half + ramp].map((d) => b.at + d));
    const stops = bumps.length === 0 ? [] : [0, ...corners.filter((d) => d > 0 && d < length).sort((a, b) => a - b), length];
    for (const d of stops) {
      const [x, y, z] = between(p, q, d / length);
      const next: Vec3 = [x, y, z + away * heightAt(d)];
      if (apart(out[out.length - 1]!, next) > 1e-9) out.push(next);
    }
    if (apart(out[out.length - 1]!, q) > 1e-9) out.push(q);
  }
  return out;
}

/** A cable as made: the insulated part and the bare core soldered at each end */
export interface WireShape {
  /** End to end, for the next cable to go over */
  path: Vec3[];
  jacket: Vec3[];
  cores: Vec3[][];
}

/** `laid` are the paths already on the tile that this cable goes over */
export function wireShape(cable: ThreadCable, laid: readonly (readonly Vec3[])[], wireRadius: number): WireShape {
  const path = bumpOver(cablePath(cable, cableLevels(wireRadius)), laid, wireRadius);
  const length = pathLength(path);
  const strip = Math.min(STRIP, length * STRIP_SHARE);
  const jacket = slicePath(path, strip, length - strip);
  // from below the core comes up through the tile to the pad
  const contact = ([x, y, z]: Vec3): Vec3[] =>
    z < 0 ? [[x, y, z], [x, y, TILE_THICK]] : [[x, y, TILE_THICK + CORE_RADIUS]];
  const cores = path.length < 2 ? [] : [
    [jacket[0]!, ...contact(path[0]!)],
    [jacket[jacket.length - 1]!, ...contact(path[path.length - 1]!)],
  ];
  return { path, jacket, cores };
}

/** Times one cable is laid across another on the same side of a tile */
export function countCrossings(result: RouteResult): number {
  const flat: CableLevels = { top: 1, bottom: -1 };
  const paths = result.threading.flatMap(({ cables }) => cables.map((c) => ({ face: c.steps[0]?.at.face, path: cablePath(c, flat) })));
  let count = 0;
  paths.forEach((a, i) => {
    for (const b of paths.slice(i + 1)) {
      if (a.face !== b.face) continue;
      for (let k = 1; k < a.path.length; k++) for (let j = 1; j < b.path.length; j++) {
        const [p, q, u, v] = [a.path[k - 1]!, a.path[k]!, b.path[j - 1]!, b.path[j]!];
        if (p[2] !== q[2] || u[2] !== v[2] || p[2] !== u[2]) continue;
        const hit = crossing(p, q, u, v);
        if (hit && hit.s > 1e-6 && hit.s < 1 - 1e-6) count++;
      }
    }
  });
  return count;
}
