/** The fab parts under their KiCad names: pads and courtyards in mm, y up, about the part's origin. */
import { FAB_OUTLINES } from "./fab-outlines.generated.js";
import { carriesCopper, padAt, padPoints, padSize } from "./footprint.js";
import { componentById } from "./library.js";
import type { Side, Vec2 } from "./route-result.js";

export interface FabPad {
  /** As in the footprint, so several pads can share one. Empty on a pad that only holds the part down. */
  name: string;
  pos: Vec2;
  size: Vec2;
  round: boolean;
  /** Side a cable is soldered from */
  side: Side;
}

export interface Box {
  min: Vec2;
  max: Vec2;
}

export interface FabFootprint {
  name: string;
  note: string;
  pads: readonly FabPad[];
  courtyard: Box;
  /** Radius of the coin cell it holds, centred on the origin */
  cell?: number;
}

export type Check = { ok: true } | { ok: false; reason: string };

export const COIN_CELL_HOLDER = "Battery-Holder_Coin-Cell_CR2032_Linx_BAT-HLD-001";
/** CR2032 */
const COIN_CELL_RADIUS = 10;

/** UL1007 22 AWG over its insulation, as cableDiameter in the router */
export const CABLE_MM = 1.57;
/** Cables soldered side by side may press together this much, as strip_touch_fraction in the router */
const CABLE_TOUCH = 0.8;

/** KiCad draws courtyards this far off the part. */
export const COURTYARD_EXCESS = 0.25;
/** A middle pad this far inside the part on every side is under it. */
const EXPOSED_PAD_INSET = 0.5;

export const FAB_NAMES: readonly string[] = Object.keys(FAB_OUTLINES);

const cache = new Map<string, FabFootprint>();

export function fabFootprint(name: string): FabFootprint | undefined {
  const known = cache.get(name);
  if (known) return known;
  const outline = Object.hasOwn(FAB_OUTLINES, name) ? FAB_OUTLINES[name] : undefined;
  const component = outline && componentById(outline.id);
  if (!component) return undefined;
  const [x0, y0, x1, y1] = outline.courtyard;
  const courtyard: Box = { min: [x0, y0], max: [x1, y1] };
  const cell = name === COIN_CELL_HOLDER ? COIN_CELL_RADIUS : undefined;
  const copper = Object.entries(component.footprint).filter(([, pad]) => carriesCopper(pad)).sort((a, b) => a[1].index - b[1].index);
  const flat = copper.map(([key, pad]) => {
    const { x, y } = padAt(pad);
    const { w, h } = padSize(pad);
    return {
      // the library numbers repeats: 1, 1_1, 1_2, and _1 without a name
      name: key.replace(/_\d+$/, ""),
      pos: [x, y] as Vec2,
      size: [w, h] as Vec2,
      round: isRound(padPoints(pad)),
      leg: pad.drill !== undefined,
    };
  });
  const pads = flat.map(({ leg, ...pad }): FabPad => {
    const underCell = cell !== undefined && Math.hypot(...pad.pos) < cell;
    const fromBelow = leg || underCell || isExposed(pad, flat, courtyard) || isBoxedIn(pad, flat);
    return { ...pad, side: fromBelow ? "bottom" : "top" };
  });
  const footprint: FabFootprint = { name, note: component.note, pads, courtyard, ...(cell === undefined ? {} : { cell }) };
  cache.set(name, footprint);
  return footprint;
}

function isRound(points: readonly { x: number; y: number }[]): boolean {
  const radii = points.map((p) => Math.hypot(p.x, p.y));
  return points.length > 8 && Math.max(...radii) - Math.min(...radii) < 1e-3;
}

type PadShape = Pick<FabPad, "name" | "pos" | "size">;

// isExposed and isBoxedIn follow find_access in core/src/footprint.cpp

/** Whether a pad lies under the middle of the package */
function isExposed(pad: PadShape, pads: readonly PadShape[], courtyard: Box): boolean {
  if (pads.length <= 2) return false;
  const row = boxAround(pads);
  return ([0, 1] as const).every((k) => {
    const half = pad.size[k] / 2;
    const inMiddle = Math.abs(pad.pos[k] - (row.min[k] + row.max[k]) / 2) <= half + 1e-6;
    const inset = Math.min(pad.pos[k] - half - courtyard.min[k], courtyard.max[k] - pad.pos[k] - half) - COURTYARD_EXCESS;
    return inMiddle && inset >= EXPOSED_PAD_INSET;
  });
}

/** Whether other pads block the way out on all four sides */
function isBoxedIn(pad: PadShape, pads: readonly PadShape[]): boolean {
  const blocked = (along: 0 | 1, sign: 1 | -1) => {
    const across = along === 0 ? 1 : 0;
    return pads.some((q) =>
      q.name !== pad.name && sign * (q.pos[along] - pad.pos[along]) > 0 &&
      Math.abs(q.pos[across] - pad.pos[across]) < (pad.size[across] + q.size[across]) / 2 - 1e-6);
  };
  return blocked(0, 1) && blocked(0, -1) && blocked(1, 1) && blocked(1, -1);
}

export function boxAround(pads: readonly { pos: Vec2; size: Vec2 }[]): Box {
  const edge = (axis: 0 | 1, sign: 1 | -1) => pads.map((p) => p.pos[axis] + (sign * p.size[axis]) / 2);
  return {
    min: [Math.min(...edge(0, -1)), Math.min(...edge(1, -1))],
    max: [Math.max(...edge(0, 1)), Math.max(...edge(1, 1))],
  };
}

/** Whether 22 AWG cables fit side by side on the part's pads */
export function wireable(name: string): Check {
  const footprint = fabFootprint(name);
  if (!footprint) return { ok: false, reason: `there is no fab part called ${name}` };
  const wired = footprint.pads.filter((p) => p.name !== "");
  let nearest = { apart: Infinity, a: "", b: "" };
  wired.forEach((a, i) => wired.slice(i + 1).forEach((b) => {
    const apart = Math.hypot(a.pos[0] - b.pos[0], a.pos[1] - b.pos[1]);
    if (a.name !== b.name && apart < nearest.apart) nearest = { apart, a: a.name, b: b.name };
  }));
  if (nearest.apart >= CABLE_TOUCH * CABLE_MM) return { ok: true };
  return {
    ok: false,
    reason: `pads ${nearest.a} and ${nearest.b} are ${nearest.apart.toFixed(2)} mm apart, too close for ${CABLE_MM} mm cables`,
  };
}
