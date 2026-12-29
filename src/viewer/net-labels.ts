import { cableSizes } from "../threading/cable-geometry.js";
import { bodyOutline, courtyard } from "../fabrication/net-outlines.js";
import type { NetScene } from "../design/net-scene.js";
import type { RoutedComponent, Vec2 } from "../schema/route-result.js";

/** Something a name should not cover: a line from a to b, this wide to each side */
export type Obstacle = readonly [a: Vec2, b: Vec2, radius: number];

export interface PartLabel {
  part: RoutedComponent;
  at: Vec2;
}

export const NAME_SIZE = 2.2;
const LETTER_WIDTH = 0.66;
const CLEARANCE = 0.4;
/** Shorter side of a part whose name fits on top of it */
const ROOMY = 6;
/** Above first, then below and the sides, then the corners */
const DIRECTIONS: readonly Vec2[] = [[0, 1], [0, -1], [1, 0], [-1, 0], [1, 1], [-1, 1], [1, -1], [-1, -1]];

function distance([a, b, radius]: Obstacle, x: number, y: number): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const px = x - a[0];
  const py = y - a[1];
  const t = Math.min(1, Math.max(0, (px * dx + py * dy) / (dx * dx + dy * dy || 1)));
  // Math.hypot is several times slower
  return Math.sqrt((px - t * dx) ** 2 + (py - t * dy) ** 2) - radius;
}

/** Middle of a rectangle */
const middle = ([a, , c]: readonly Vec2[]): Vec2 => [(a![0] + c![0]) / 2, (a![1] + c![1]) / 2];

function obstacles({ faces, components, result }: NetScene): Obstacle[][] {
  const out: Obstacle[][] = faces.map(({ flat }) => flat.map((a, i): Obstacle => [a, flat[(i + 1) % flat.length]!, CLEARANCE]));
  for (const { face, bodyCentre: [x, y], axis, body } of components) {
    const half = Math.max(0, (body[0] - body[1]) / 2);
    const end = (s: number): Vec2 => [x + axis[0] * half * s, y + axis[1] * half * s];
    out[face]!.push([end(-1), end(1), body[1] / 2]);
  }
  if (!result) return out;
  const { wireRadius, holeRadius } = cableSizes(result.params);
  for (const { segments } of result.nets) for (const { kind, a, b } of segments) {
    if (kind === "run" || kind === "pad") out[a.face]!.push([a.pos, b.pos, wireRadius]);
  }
  for (const hole of result.holes) if (hole.through) out[hole.face]!.push([hole.pos, hole.pos, holeRadius]);
  for (const c of result.pogoConnectors) {
    if (!c.used) continue;
    for (const { face, pos, dir } of [c.male, c.female]) {
      const half = (c.length - c.width) / 2;
      out[face]!.push([[pos[0] - dir[0] * half, pos[1] - dir[1] * half], [pos[0] + dir[0] * half, pos[1] + dir[1] * half], c.width / 2]);
    }
  }
  return out;
}

/** Where to write each part's id: on it if it is big, else beside it where the least is in the way */
export function placeLabels(scene: NetScene): PartLabel[] {
  const taken = obstacles(scene);
  return scene.components.map((part) => {
    if (Math.min(...part.body) >= ROOMY) return { part, at: part.cell?.pos ?? middle(bodyOutline(part)) };
    const width = part.id.length * LETTER_WIDTH * NAME_SIZE;
    const outline = courtyard(part);
    const reach: Vec2 = [
      Math.max(...outline.map((p) => p[0])) - part.bodyCentre[0] + width / 2 + CLEARANCE,
      Math.max(...outline.map((p) => p[1])) - part.bodyCentre[1] + NAME_SIZE / 2 + CLEARANCE,
    ];
    const beside = taken[part.face]!;
    let best = { at: part.bodyCentre, room: -Infinity };
    for (const [dx, dy] of DIRECTIONS) {
      const at: Vec2 = [part.bodyCentre[0] + dx * reach[0], part.bodyCentre[1] + dy * reach[1]];
      const room = roomAround(at, width, beside, best.room);
      if (room > best.room) best = { at, room };
      if (room >= 0) break;
    }
    const [x, y] = best.at;
    beside.push([[x - width / 2, y], [x + width / 2, y], NAME_SIZE / 2]);
    return { part, at: best.at };
  });
}

/** Room left around a name's middle line, less half its height. It need not be exact once it is under `least`. */
function roomAround([x, y]: Vec2, width: number, beside: readonly Obstacle[], least: number): number {
  let room = Infinity;
  for (const obstacle of beside) {
    for (let s = -0.5; s <= 0.5; s += 0.25) room = Math.min(room, distance(obstacle, x + s * width, y) - NAME_SIZE / 2);
    if (room <= least) break;
  }
  return room;
}
