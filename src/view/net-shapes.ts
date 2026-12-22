/** Outlines and colours shared by the flat, folded and threading views. mm. */
import { TILE_THICK } from "../model/cable-geometry.js";
import type { ComponentPad, Joint, RoutedComponent, Tile, Vec2 } from "../model/route-result.js";

export const TILE_COLOR = "#dfe3e8";
export const CLOTH_COLOR = "#5a5048";
/** The cloth where it shows between tiles in the flat drawing */
export const CLOTH_EDGE_COLOR = "#c6beb6";
export const HINGE_COLOR = "#b08d57";
export const SEAM_COLOR = "#8a8f98";
export const OPEN_COLOR = "#30343a";
export const HOLE_COLOR = "#30343a";
export const PAD_COLOR = "#ffa50a";
export const BODY_COLOR = "#4b515b";
export const CELL_COLOR = "#b8bcc2";
export const HOUSING_COLOR = "#1d1f23";
export const FEMALE_COLOR = "#4a4e56";
export const GOLD_COLOR = "#d4a72c";
export const MAGNET_COLOR = "#c9ccd1";
const NO_NET_COLOR = "#9aa0a6";

/** From a joint to the printed tile on each side of it */
export const TILE_GAP = 0.8;
const MAX_SIDE_GAP = 4;

export function netColor(colors: Readonly<Record<string, string>>, net: string | null): string {
  return (net !== null && colors[net]) || NO_NET_COLOR;
}

/** "seam 2" or "hinge 1", numbered like the labels in the threading steps */
export function jointName(joints: readonly Joint[], index: number): string {
  const { hinge } = joints[index]!;
  return `${hinge ? "hinge" : "seam"} ${joints.slice(0, index + 1).filter((j) => j.hinge === hinge).length}`;
}

/** Gap to leave along each side of a tile so that neighbours closing onto their outer sides do not meet */
export function sideGaps(tile: Tile, joints: readonly Joint[]): number[] {
  return tile.sides.map((_, k) => {
    const joint = joints.find((j) => (j.faceA === tile.id && j.sideA === k) || (j.faceB === tile.id && j.sideB === k));
    const valley = joint ? joint.dihedral - Math.PI : 0;
    return valley <= 0 ? TILE_GAP : Math.min(MAX_SIDE_GAP, Math.max(TILE_GAP, TILE_THICK * Math.tan(valley / 2)));
  });
}

/** Moves side k of a simple polygon inward by gaps[k]; corners land where neighbouring sides meet */
export function insetPolygon(poly: readonly Vec2[], gaps: readonly number[]): Vec2[] {
  const n = poly.length;
  const next = (i: number): Vec2 => poly[(i + 1) % n]!;
  const inward = poly.reduce((sum, a, i) => sum + a[0] * next(i)[1] - next(i)[0] * a[1], 0) >= 0 ? 1 : -1;
  for (let share = 1; share > 0.05; share /= 2) {
    const sides = poly.map((a, i) => {
      const b = next(i);
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const nx = (-(b[1] - a[1]) / length) * inward;
      const ny = ((b[0] - a[0]) / length) * inward;
      return { nx, ny, d: nx * a[0] + ny * a[1] + gaps[i]! * share };
    });
    const inner = poly.map((p, i): Vec2 => {
      const [e, f] = [sides[(i + n - 1) % n]!, sides[i]!];
      const det = e.nx * f.ny - e.ny * f.nx;
      if (Math.abs(det) < 1e-9) return [p[0] + f.nx * gaps[i]! * share, p[1] + f.ny * gaps[i]! * share];
      return [(e.d * f.ny - f.d * e.ny) / det, (e.nx * f.d - f.nx * e.d) / det];
    });
    const intact = poly.every((a, i) => {
      const [b, p, q] = [next(i), inner[i]!, inner[(i + 1) % n]!];
      return (b[0] - a[0]) * (q[0] - p[0]) + (b[1] - a[1]) * (q[1] - p[1]) > 0;
    });
    if (intact) return inner;
  }
  return [...poly];
}

/** Rounded bar centred at `centre`, `length` along `dir` */
export function stadium(centre: Vec2, dir: Vec2, length: number, width: number): Vec2[] {
  const r = width / 2;
  const half = Math.max(0, length / 2 - r);
  const steps = 8;
  return [1, -1].flatMap((end) => Array.from({ length: steps + 1 }, (_, i): Vec2 => {
    const a = -Math.PI / 2 + (Math.PI * i) / steps;
    const u = (half + Math.cos(a) * r) * end;
    const v = Math.sin(a) * r * end;
    return [centre[0] + dir[0] * u - dir[1] * v, centre[1] + dir[1] * u + dir[0] * v];
  }));
}

/** A rectangle in a part's own frame, on its tile */
function box({ bodyCentre, axis }: RoutedComponent, x0: number, x1: number, y0: number, y1: number, centre: Vec2 = bodyCentre): Vec2[] {
  const at = (x: number, y: number): Vec2 => [centre[0] + axis[0] * x - axis[1] * y, centre[1] + axis[1] * x + axis[0] * y];
  return [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)];
}

/** The room a part takes, pads included */
export function courtyard(part: RoutedComponent): Vec2[] {
  const [w, h] = [part.body[0] / 2, part.body[1] / 2];
  return box(part, -w, w, -h, h);
}

export function padOutline(part: RoutedComponent, pad: ComponentPad): Vec2[] {
  const [w, h] = [pad.size[0] / 2, pad.size[1] / 2];
  return box(part, -w, w, -h, h, pad.pos);
}

/** Pads reaching this far into the middle of the courtyard are under the body */
const MIDDLE = 0.2;

/** The rigid body: the largest rectangle about the middle of the courtyard that is clear of the pads beside it */
export function bodyOutline(part: RoutedComponent): Vec2[] {
  const { bodyCentre, axis, body, pads } = part;
  const [w, h] = [body[0] / 2, body[1] / 2];
  // how far the body could reach towards +x, -x, +y and -y before it met each pad
  const reaches = pads.filter((pad) => pad.side === "top").map(({ pos, size }) => {
    const [dx, dy] = [pos[0] - bodyCentre[0], pos[1] - bodyCentre[1]];
    const x = dx * axis[0] + dy * axis[1];
    const y = dy * axis[0] - dx * axis[1];
    return { right: x - size[0] / 2, left: -x - size[0] / 2, up: y - size[1] / 2, down: -y - size[1] / 2 };
  });
  let best = { area: 0, outline: courtyard(part) };
  const cuts = (all: number[], full: number): number[] => [full, ...all.filter((v) => v >= MIDDLE * full && v < full)];
  for (const right of cuts(reaches.map((r) => r.right), w)) {
    for (const left of cuts(reaches.map((r) => r.left), w)) {
      const between = reaches.filter((r) => r.right < right && r.left < left);
      const up = Math.min(h, ...between.filter((r) => r.up > r.down).map((r) => r.up));
      const down = Math.min(h, ...between.filter((r) => r.up <= r.down).map((r) => r.down));
      const area = (right + left) * (up + down);
      if (Math.min(up, down) < MIDDLE * h || area <= best.area) continue;
      best = { area, outline: box(part, -left, right, -down, up) };
    }
  }
  return best.outline;
}
