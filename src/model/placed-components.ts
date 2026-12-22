/** Design parts as placed on the flat net, before the router has run. Mirrors make_part in core/src/board.cpp. */
import type { Design, DesignPart } from "./design.js";
import { boxAround, type Check, COURTYARD_EXCESS, type FabFootprint, fabFootprint } from "./fab-library.js";
import { convexOverlap, inPolygon, insidePolygon } from "./polygon.js";
import type { ComponentPad, RoutedComponent, Tile, Vec2 } from "./route-result.js";

const CELL_SIDES = 32;

/** Parts of the design, in order. A part the library does not have is left out. */
export function placeComponents(design: Design): RoutedComponent[] {
  const nets = new Map(design.pads.map((p) => [padKey(p.part, p.pad), p.net]));
  return design.parts.flatMap((part) => {
    const footprint = fabFootprint(part.footprint);
    return footprint ? [placeComponent(part, footprint, nets)] : [];
  });
}

const padKey = (part: string, pad: string): string => JSON.stringify([part, pad]);

function placeComponent(part: DesignPart, footprint: FabFootprint, nets: ReadonlyMap<string, string>): RoutedComponent {
  const toTile = placer(part);
  const pads = footprint.pads.map((pad): ComponentPad => ({
    ...pad,
    net: nets.get(padKey(part.id, pad.name)) ?? null,
    pos: toTile(pad.pos),
  }));
  const { min, max } = footprint.courtyard;
  return {
    id: part.id,
    footprint: part.footprint,
    face: part.tile,
    pos: part.pos,
    axis: axisOf(part),
    body: [max[0] - min[0], max[1] - min[1]],
    bodyCentre: toTile([(min[0] + max[0]) / 2, (min[1] + max[1]) / 2]),
    ...(footprint.cell === undefined ? {} : { cell: { pos: part.pos, radius: footprint.cell } }),
    pads,
  };
}

function axisOf(part: DesignPart): Vec2 {
  const angle = (part.rot * Math.PI) / 180;
  return [Math.cos(angle), Math.sin(angle)];
}

/** Maps footprint coordinates onto the tile */
function placer(part: DesignPart): (p: Vec2) => Vec2 {
  const [c, s] = axisOf(part);
  return ([x, y]) => [part.pos[0] + c * x - s * y, part.pos[1] + s * x + c * y];
}

/** Id of the tile under a flat-net point, or null */
export function tileAt(faces: readonly Tile[], point: Vec2): number | null {
  return faces.find((f) => inPolygon(f.flat, point))?.id ?? null;
}

/** Whether a part, placed or not yet, lies on its tile clear of the design's other parts */
export function fitsOnTile(design: Design, faces: readonly Tile[], part: DesignPart): Check {
  const footprint = fabFootprint(part.footprint);
  if (!footprint) return { ok: false, reason: `there is no fab part called ${part.footprint}` };
  const tile = faces.find((f) => f.id === part.tile);
  if (!tile) return { ok: false, reason: `there is no tile ${part.tile}` };
  // the courtyard's margin may hang over the edge
  if (!coverOf(part, footprint, -COURTYARD_EXCESS).every((shape) => insidePolygon(tile.flat, shape))) {
    return { ok: false, reason: "off the tile" };
  }
  const ours = coverOf(part, footprint);
  const hit = design.parts.find((other) => {
    const theirs = other.id !== part.id && other.tile === part.tile && fabFootprint(other.footprint);
    return theirs && coverOf(other, theirs).some((a) => ours.some((b) => convexOverlap(a, b)));
  });
  return hit ? { ok: false, reason: `overlaps ${hit.id}` } : { ok: true };
}

/** Convex shapes a part covers: its courtyard, grown by `grow`, with any pad outside it, and the coin cell */
function coverOf(part: DesignPart, { courtyard, pads, cell }: FabFootprint, grow = 0): Vec2[][] {
  const row = boxAround(pads);
  const [x0, y0] = ([0, 1] as const).map((k) => Math.min(courtyard.min[k] - grow, row.min[k])) as [number, number];
  const [x1, y1] = ([0, 1] as const).map((k) => Math.max(courtyard.max[k] + grow, row.max[k])) as [number, number];
  const corners: Vec2[] = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  const box = corners.map(placer(part));
  if (cell === undefined) return [box];
  const round = Array.from({ length: CELL_SIDES }, (_, i): Vec2 => {
    const angle = (2 * Math.PI * i) / CELL_SIDES;
    return [part.pos[0] + cell * Math.cos(angle), part.pos[1] + cell * Math.sin(angle)];
  });
  return [box, round];
}
