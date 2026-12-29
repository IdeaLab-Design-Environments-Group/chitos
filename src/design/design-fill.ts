/** Quick fill: an LED at every corner of every tile and one coin cell */
import { addPart, assignPad, SUPPLY_NETS } from "./design-commands.js";
import type { Design, DesignPart } from "../schema/design.js";
import { COIN_CELL_HOLDER } from "../parts/fab-library.js";
import { fitsOnTile } from "./placed-components.js";
import { area } from "../geometry/polygon.js";
import type { Tile, Vec2 } from "../schema/route-result.js";

const LED = "LED_1206";
/** How far an LED sits from the middle of its tile to the corner */
const LED_INSET = 0.55;
/** mm². Tiles that differ by less are equal */
const SAME_AREA = 1;

const LED_PADS = { PWR: "2", GND: "1" };
const HOLDER_PADS = { PWR: "1", GND: "2" };

export interface QuickFill {
  design: Design;
  /** What could not be placed */
  notes: readonly string[];
}

/** Replaces all parts. Nets stay, PWR and GND are added if missing. */
export function quickFill(design: Design, faces: readonly Tile[]): QuickFill {
  const missing = SUPPLY_NETS.filter((s) => !design.nets.some((n) => n.name === s.name));
  let filled: Design = { ...design, parts: [], pads: [], nets: [...design.nets, ...missing] };
  const notes: string[] = [];

  const holder = holderSpot(filled, faces);
  if (holder) filled = addWired(filled, holder, HOLDER_PADS);
  else notes.push("no tile has room for the coin-cell holder");

  let skipped = 0;
  for (const tile of faces) {
    const middle = middleOf(tile);
    for (const corner of tile.flat) {
      const pos: Vec2 = [middle[0] + LED_INSET * (corner[0] - middle[0]), middle[1] + LED_INSET * (corner[1] - middle[1])];
      const led = { footprint: LED, tile: tile.id, pos, rot: heading(corner, middle) };
      if (fits(filled, faces, led)) filled = addWired(filled, led, LED_PADS);
      else skipped++;
    }
  }
  if (skipped > 0) notes.push(`${skipped} ${skipped === 1 ? "corner has" : "corners have"} no room for an LED`);
  return { design: filled, notes };
}

type NewPart = Omit<DesignPart, "id">;

/** On the largest tile that takes it, the first of equals, pointing at a corner or along a side */
function holderSpot(design: Design, faces: readonly Tile[]): NewPart | undefined {
  const size = (tile: Tile): number => Math.round(area(tile.flat) / SAME_AREA);
  for (const tile of [...faces].sort((a, b) => size(b) - size(a))) {
    const middle = middleOf(tile);
    const turns = [
      ...tile.flat.map((corner) => heading(middle, corner)),
      ...tile.flat.map((corner, i) => heading(corner, tile.flat[(i + 1) % tile.flat.length]!)),
    ];
    for (const rot of turns) {
      const holder = { footprint: COIN_CELL_HOLDER, tile: tile.id, pos: middle, rot };
      if (fits(design, faces, holder)) return holder;
    }
  }
  return undefined;
}

const fits = (design: Design, faces: readonly Tile[], part: NewPart): boolean => fitsOnTile(design, faces, { id: "", ...part }).ok;

function addWired(design: Design, part: NewPart, pads: Readonly<Record<string, string>>): Design {
  const added = addPart(design, part);
  const { id } = added.parts.at(-1)!;
  return Object.entries(pads).reduce((d, [net, pad]) => assignPad(d, id, pad, net), added);
}

/** Mean of the corners, as face::centroid */
function middleOf(tile: Tile): Vec2 {
  const [x, y] = [0, 1].map((k) => tile.flat.reduce((sum, p) => sum + p[k]!, 0) / tile.flat.length) as [number, number];
  return [x, y];
}

const heading = (from: Vec2, to: Vec2): number => (Math.atan2(to[1] - from[1], to[0] - from[0]) * 180) / Math.PI;
