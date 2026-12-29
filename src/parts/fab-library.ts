/** The fab parts under their KiCad names: pads and courtyards in mm, y up, about the part's origin. */
import table from "./fab-parts.generated.json";
import type { Side, Vec2 } from "../schema/route-result.js";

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
  /** What of the tile it covers: the courtyard without the free room around it */
  body: Box;
  /** Radius of the coin cell it holds, centred on the origin */
  cell?: number;
  /** Why cables do not fit on its pads */
  blocked?: string;
}

export type Check = { ok: true } | { ok: false; reason: string };

export const COIN_CELL_HOLDER = "Battery-Holder_Coin-Cell_CR2032_Linx_BAT-HLD-001";

type Extent = readonly [number, number, number, number];
type Row = Omit<FabFootprint, "name" | "courtyard" | "body"> & { courtyard: Extent; body: Extent };

const box = ([x0, y0, x1, y1]: Extent): Box => ({ min: [x0, y0], max: [x1, y1] });

/** Written by `npm run parts` from src/parts/fab */
const PARTS = new Map(Object.entries(table as unknown as Record<string, Row>).map(([name, row]): [string, FabFootprint] =>
  [name, { ...row, name, courtyard: box(row.courtyard), body: box(row.body) }]));

export const FAB_NAMES: readonly string[] = [...PARTS.keys()];

export const fabFootprint = (name: string): FabFootprint | undefined => PARTS.get(name);

/** Whether 22 AWG cables fit side by side on the part's pads */
export function wireable(name: string): Check {
  const footprint = fabFootprint(name);
  if (!footprint) return { ok: false, reason: `there is no fab part called ${name}` };
  return footprint.blocked ? { ok: false, reason: footprint.blocked } : { ok: true };
}
