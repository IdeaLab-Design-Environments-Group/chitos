/** Edits of a design. Each returns a new design and leaves the old one as it was. */
import { AppError } from "../core/errors.js";
import type { Design, DesignPart, PolyMesh } from "./design.js";
import { GND_COLOUR, nextNetColour, PWR_COLOUR } from "./net-palette.js";
import type { Tile, TileSet, Vec2 } from "./route-result.js";

export const DEFAULT_LONGEST_EDGE = 70;
export const DEFAULT_MAX_TILES = 12;
export const MIN_JOINT_PINS = 2;
export const MAX_JOINT_PINS = 5;

export const SUPPLY_NETS = [
  { name: "PWR", color: PWR_COLOUR },
  { name: "GND", color: GND_COLOUR },
] as const;

/** Reference letters by the start of the KiCad name, first match wins */
const PART_PREFIXES: readonly (readonly [RegExp, string])[] = [
  [/^(LED|Diode|SOD)/, "D"],
  [/^Battery/, "BT"],
  [/^(Button|Switch)/, "SW"],
  [/^(Conn|Header|Pin(Header|Socket)|TerminalBlock|CUIDevices)/, "J"],
  [/^(Crystal|ECS)/, "Y"],
  [/^Potentiometer/, "RV"],
  [/^Jumper/, "JP"],
  [/^(C|CP)_/, "C"],
  [/^R_/, "R"],
  [/^L_/, "L"],
  [/^Q_/, "Q"],
];

export function newDesign(name: string, mesh: PolyMesh): Design {
  return {
    version: 1,
    name,
    mesh,
    longestEdge: DEFAULT_LONGEST_EDGE,
    maxTiles: DEFAULT_MAX_TILES,
    parts: [],
    nets: SUPPLY_NETS,
    pads: [],
    jointPins: [],
  };
}

/** Lowest free id for a footprint, such as D3 */
export function nextPartId(parts: readonly DesignPart[], footprint: string): string {
  const prefix = PART_PREFIXES.find(([start]) => start.test(footprint))?.[1] ?? "U";
  return firstFree(prefix, parts.map((p) => p.id));
}

function firstFree(prefix: string, taken: readonly string[]): string {
  let n = 1;
  while (taken.includes(`${prefix}${n}`)) n++;
  return `${prefix}${n}`;
}

/** Adds a part last in the list, with a new id */
export function addPart(design: Design, part: Omit<DesignPart, "id">): Design {
  return { ...design, parts: [...design.parts, { id: nextPartId(design.parts, part.footprint), ...part }] };
}

function editPart(design: Design, id: string, edit: (part: DesignPart) => DesignPart): Design {
  return { ...design, parts: design.parts.map((p) => (p.id === id ? edit(p) : p)) };
}

export function movePart(design: Design, id: string, tile: number, pos: Vec2): Design {
  return editPart(design, id, (p) => ({ ...p, tile, pos }));
}

/** Turns a part anticlockwise about its origin */
export function rotatePart(design: Design, id: string, degrees = 90): Design {
  return editPart(design, id, (p) => ({ ...p, rot: oneTurn(p.rot + degrees) }));
}

const oneTurn = (degrees: number): number => ((degrees % 360) + 360) % 360;

export function removePart(design: Design, id: string): Design {
  return { ...design, parts: design.parts.filter((p) => p.id !== id), pads: design.pads.filter((p) => p.part !== id) };
}

/** Adds a net in the next free colour, named N1, N2... unless a name is given */
export function addNet(design: Design, name?: string): Design {
  const names = design.nets.map((n) => n.name);
  const net = { name: name === undefined ? firstFree("N", names) : freeNetName(name, names), color: nextNetColour(design.nets.map((n) => n.color)) };
  return { ...design, nets: [...design.nets, net] };
}

export function renameNet(design: Design, from: string, to: string): Design {
  const name = freeNetName(to, design.nets.map((n) => n.name).filter((n) => n !== from));
  return {
    ...design,
    nets: design.nets.map((n) => (n.name === from ? { ...n, name } : n)),
    pads: design.pads.map((p) => (p.net === from ? { ...p, net: name } : p)),
  };
}

function freeNetName(name: string, taken: readonly string[]): string {
  const trimmed = name.trim();
  if (trimmed === "") throw new AppError("create", "a net needs a name");
  if (taken.includes(trimmed)) throw new AppError("create", `there is already a net called "${trimmed}"`);
  return trimmed;
}

export function recolourNet(design: Design, name: string, color: string): Design {
  return { ...design, nets: design.nets.map((n) => (n.name === name ? { ...n, color } : n)) };
}

export function removeNet(design: Design, name: string): Design {
  return { ...design, nets: design.nets.filter((n) => n.name !== name), pads: design.pads.filter((p) => p.net !== name) };
}

/** Puts every pad of that name on a net, off any net it was on */
export function assignPad(design: Design, part: string, pad: string, net: string): Design {
  if (pad === "") throw new AppError("create", "a pad without a name cannot be on a net");
  return { ...design, pads: [...clearPad(design, part, pad).pads, { part, pad, net }] };
}

export function clearPad(design: Design, part: string, pad: string): Design {
  return { ...design, pads: design.pads.filter((p) => p.part !== part || p.pad !== pad) };
}

/** Null makes the joint automatic */
export function setJointPins(design: Design, joint: number, pins: number | null): Design {
  if (pins !== null && (!Number.isInteger(pins) || pins < MIN_JOINT_PINS || pins > MAX_JOINT_PINS)) {
    throw new AppError("create", `a connector has ${MIN_JOINT_PINS} to ${MAX_JOINT_PINS} pins`);
  }
  const count = Math.max(design.jointPins.length, joint + 1);
  const jointPins = Array.from({ length: count }, (_, i) => (i === joint ? pins : design.jointPins[i] ?? null));
  while (jointPins.at(-1) === null) jointPins.pop();
  return { ...design, jointPins };
}

/** Keeps the tiles as they are, so that part positions stay valid */
export function withPattern(design: Design, tiles: TileSet): Design {
  return { ...design, pattern: tiles.faces.map(({ flat, folded }) => ({ flat, folded })) };
}

function withoutPattern({ pattern: _, ...design }: Design): Design {
  return design;
}

/** The tiles change with it: make them again, then call refitParts. */
export function setLongestEdge(design: Design, longestEdge: number): Design {
  if (!(longestEdge > 0) || longestEdge === Infinity) throw new AppError("create", "the longest edge must be more than 0 mm");
  return { ...withoutPattern(design), longestEdge };
}

/** The tiles change with it: make them again, then call refitParts. */
export function setMaxTiles(design: Design, maxTiles: number): Design {
  if (!Number.isInteger(maxTiles) || maxTiles < 1) throw new AppError("create", "the tile limit must be a whole number from 1");
  return { ...withoutPattern(design), maxTiles };
}

/**
 * Moves parts along when the tiles are made again. Parts whose tile is gone or changed shape are removed.
 * With another number of tiles the joints are others too, so their pins go back to the default.
 */
export function refitParts(design: Design, before: readonly Tile[], after: readonly Tile[]): Design {
  const start = before.length === after.length ? design : { ...design, jointPins: [] };
  return design.parts.reduce((d, part) => {
    const from = before.find((t) => t.id === part.tile);
    const to = after.find((t) => t.id === part.tile);
    const move = from && to && similarity(from.flat, to.flat);
    if (!move) return removePart(d, part.id);
    return editPart(d, part.id, (p) => ({ ...p, pos: move.apply(p.pos), rot: oneTurn(p.rot + move.degrees) }));
  }, start);
}

/** The turn, scale and shift taking one polygon to another corner by corner, if there is one */
function similarity(from: readonly Vec2[], to: readonly Vec2[]): { apply: (p: Vec2) => Vec2; degrees: number } | null {
  if (from.length !== to.length) return null;
  const [a, b] = [from[0]!, from[1]!];
  const [c, d] = [to[0]!, to[1]!];
  const [ux, uy, vx, vy] = [b[0] - a[0], b[1] - a[1], d[0] - c[0], d[1] - c[1]];
  const lengthSquared = ux * ux + uy * uy;
  const re = (vx * ux + vy * uy) / lengthSquared;
  const im = (vy * ux - vx * uy) / lengthSquared;
  const apply = ([x, y]: Vec2): Vec2 => [
    c[0] + re * (x - a[0]) - im * (y - a[1]),
    c[1] + im * (x - a[0]) + re * (y - a[1]),
  ];
  const tolerance = 1e-3 * Math.hypot(vx, vy);
  const same = from.every((p, i) => Math.hypot(apply(p)[0] - to[i]![0], apply(p)[1] - to[i]![1]) < tolerance);
  return same ? { apply, degrees: (Math.atan2(im, re) * 180) / Math.PI } : null;
}
