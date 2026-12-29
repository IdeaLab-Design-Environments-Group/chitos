/** Edits of a design. Each returns a new design and leaves the old one as it was. */
import { AppError } from "../base/errors.js";
import type { Design, DesignPart, PatternTile } from "../schema/design.js";
import { GND_COLOUR, nextNetColour, PWR_COLOUR } from "./net-palette.js";
import type { Vec2 } from "../schema/route-result.js";

/** mm. Models are made this large */
export const DEFAULT_LONGEST_EDGE = 70;
/** Denser models are simplified to this many tiles, so that parts and connectors have room */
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

export function newDesign(name: string, pattern: readonly PatternTile[]): Design {
  return {
    version: 1,
    name,
    pattern,
    parts: [],
    nets: SUPPLY_NETS,
    pads: [],
    jointPins: [],
  };
}

export const oneTurn = (degrees: number): number => ((degrees % 360) + 360) % 360;

/** Lowest free id for a footprint, such as D3 */
export function nextPartId(parts: readonly DesignPart[], footprint: string): string {
  const prefix = PART_PREFIXES.find(([start]) => start.test(footprint))?.[1] ?? "U";
  return firstFree(prefix, parts.map((p) => p.id));
}

function firstFree(prefix: string, names: readonly string[]): string {
  const taken = new Set(names);
  let n = 1;
  while (taken.has(`${prefix}${n}`)) n++;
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

export function removePart(design: Design, id: string): Design {
  return { ...design, parts: design.parts.filter((p) => p.id !== id), pads: design.pads.filter((p) => p.part !== id) };
}

/** Adds a net in the next free colour, named N1, N2... unless a name is given */
export function addNet(design: Design, name?: string): Design {
  const names = design.nets.map((n) => n.name);
  const color = nextNetColour(design.nets.map((n) => n.color));
  return { ...design, nets: [...design.nets, { name: name === undefined ? firstFree("N", names) : freeNetName(name, names), color }] };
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
  return withJointPins(design, Array.from({ length: count }, (_, i) => (i === joint ? pins : design.jointPins[i] ?? null)));
}

/** Automatic joints at the end are left out */
export function withJointPins(design: Design, pins: Design["jointPins"]): Design {
  const jointPins = [...pins];
  while (jointPins.at(-1) === null) jointPins.pop();
  return { ...design, jointPins };
}
