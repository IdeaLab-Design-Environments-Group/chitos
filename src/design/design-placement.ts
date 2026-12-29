import type { Design, DesignPart } from "../schema/design.js";
import { type Check, fabFootprint } from "../parts/fab-library.js";
import { fitsOnTile, tileAt } from "./placed-components.js";
import type { RoutedComponent, Tile, Vec2 } from "../schema/route-result.js";

/** Halvings on the way to a spot that is taken, to about 1/250 of the distance */
const SLIDE_STEPS = 8;

function centreOffset({ footprint, rot }: DesignPart): Vec2 {
  const { min, max } = fabFootprint(footprint)?.courtyard ?? { min: [0, 0], max: [0, 0] };
  const [x, y] = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2];
  const angle = (rot * Math.PI) / 180;
  return [x * Math.cos(angle) - y * Math.sin(angle), x * Math.sin(angle) + y * Math.cos(angle)];
}

/** Middle of the room a part takes. Its origin can be at one end, or outside. */
export function centreOf(part: DesignPart): Vec2 {
  const [dx, dy] = centreOffset(part);
  return [part.pos[0] + dx, part.pos[1] + dy];
}

export function centredAt(part: DesignPart, centre: Vec2): DesignPart {
  const [dx, dy] = centreOffset(part);
  return { ...part, pos: [centre[0] - dx, centre[1] - dy] };
}

/** The part with its middle at a point, on the tile there, and whether it fits */
export function placePart(design: Design, faces: readonly Tile[], part: DesignPart, centre: Vec2): { part: DesignPart; check: Check } {
  const tile = tileAt(faces, centre);
  const placed = centredAt(tile === null ? part : { ...part, tile }, centre);
  return { part: placed, check: tile === null ? { ok: false, reason: "off the tiles" } : fitsOnTile(design, faces, placed) };
}

/** Moves a part's middle towards a point, as far as it fits */
export function slideTo(design: Design, faces: readonly Tile[], part: DesignPart, target: Vec2): DesignPart {
  const from = centreOf(part);
  const at = (share: number) => placePart(design, faces, part, [from[0] + share * (target[0] - from[0]), from[1] + share * (target[1] - from[1])]);
  const there = at(1);
  if (there.check.ok) return there.part;
  let best = part;
  let [near, far] = [0, 1];
  for (let i = 0; i < SLIDE_STEPS; i++) {
    const middle = (near + far) / 2;
    const { part: placed, check } = at(middle);
    if (check.ok) [best, near] = [placed, middle];
    else far = middle;
  }
  return best;
}

export function turned(part: DesignPart, degrees: number): DesignPart {
  const rot = (((part.rot + degrees) % 360) + 360) % 360;
  return centredAt({ ...part, rot }, centreOf(part));
}

/** Turns a part about its middle by `degrees`, or by the next multiple of it that fits. Null if none does. */
export function turnToFit(design: Design, faces: readonly Tile[], part: DesignPart, degrees: number): DesignPart | null {
  for (let turn = degrees; Math.abs(turn) < 360; turn += degrees) {
    const there = turned(part, turn);
    if (fitsOnTile(design, faces, there).ok) return there;
  }
  return null;
}

/** How far a point is outside a box about `centre` turned to `axis` */
function outside(point: Vec2, centre: Vec2, axis: Vec2, size: Vec2): number {
  const [dx, dy] = [point[0] - centre[0], point[1] - centre[1]];
  const along = Math.abs(dx * axis[0] + dy * axis[1]) - size[0] / 2;
  const across = Math.abs(dy * axis[0] - dx * axis[1]) - size[1] / 2;
  return Math.hypot(Math.max(0, along), Math.max(0, across));
}

/** Id of the part within `reach` of a point */
export function partAtPoint(components: readonly RoutedComponent[], point: Vec2, reach = 0): string | null {
  const distance = (c: RoutedComponent): number => Math.min(
    outside(point, c.bodyCentre, c.axis, c.body),
    ...c.pads.map((p) => outside(point, p.pos, c.axis, p.size)),
  );
  return nearest(components, distance, reach)?.id ?? null;
}

export interface PickedPad {
  part: string;
  pad: string;
  net: string | null;
}

/** The pad within `reach` of a point. Pads without a name only hold the part down. */
export function padAtPoint(components: readonly RoutedComponent[], point: Vec2, reach: number): PickedPad | null {
  const pads = components.flatMap((c) => c.pads.filter((pad) => pad.name !== "").map((pad) => ({ ...pad, part: c.id, axis: c.axis })));
  const pad = nearest(pads, (p) => outside(point, p.pos, p.axis, p.size), reach);
  return pad && { part: pad.part, pad: pad.name, net: pad.net };
}

function nearest<T>(items: readonly T[], distance: (item: T) => number, reach: number): T | null {
  let found: T | null = null;
  let least = reach;
  for (const item of items) {
    const d = distance(item);
    if (d <= least && (found === null || d < least)) [found, least] = [item, d];
  }
  return found;
}
