/** Design files and the autosaved draft. Same rules as schema/design.schema.json, plus the references inside. */
import { AppError } from "../core/errors.js";
import { MAX_JOINT_PINS, MIN_JOINT_PINS } from "./design-commands.js";
import type { Design, DesignNet, DesignPad, DesignPart, PatternTile, PolyMesh } from "./design.js";
import { fabFootprint } from "./fab-library.js";
import type { Vec2, Vec3 } from "./route-result.js";

const VERSION = 1;
const DRAFT_KEY = "chitos.draft";

export type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export const serializeDesign = (design: Design): string => JSON.stringify(design);

/** Throws AppError("parse") naming the first thing wrong. */
export function parseDesign(text: string): Design {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (err) {
    throw new AppError("parse", `The design is not JSON: ${err instanceof Error ? err.message : String(err)}`, err);
  }
  const version = isRecord(json) ? json.version : undefined;
  if (!Number.isInteger(version)) throw new AppError("parse", "This is not a chitos design: it has no version.");
  if (version !== VERSION) {
    const age = (version as number) > VERSION ? "newer" : "older";
    throw new AppError("parse", `The design has version ${version}, from a ${age} chitos. This one reads version ${VERSION}.`);
  }
  const design = readDesign(json);
  checkReferences(design);
  return design;
}

/** Throws AppError("io") if the browser has no room for it. */
export function saveDraft(storage: DraftStorage, design: Design): void {
  try {
    storage.setItem(DRAFT_KEY, serializeDesign(design));
  } catch (err) {
    throw new AppError("io", "The design is too large to autosave in this browser, save it to a file.", err);
  }
}

/** The autosaved design, or null. Throws like parseDesign if it is damaged. */
export function loadDraft(storage: DraftStorage): Design | null {
  const text = storage.getItem(DRAFT_KEY);
  return text === null ? null : parseDesign(text);
}

export function clearDraft(storage: DraftStorage): void {
  storage.removeItem(DRAFT_KEY);
}

function readDesign(json: unknown): Design {
  const d = fields(json, "", ["version", "name", "mesh", "longestEdge", "maxTiles", "parts", "nets", "pads", "jointPins"], ["pattern", "params"]);
  return {
    version: VERSION,
    name: text(d.name, "name"),
    mesh: readMesh(d.mesh),
    longestEdge: positive(d.longestEdge, "longestEdge"),
    maxTiles: whole(d.maxTiles, "maxTiles", 1),
    parts: list(d.parts, "parts", readPart),
    nets: list(d.nets, "nets", readNet),
    pads: list(d.pads, "pads", readPad),
    jointPins: list(d.jointPins, "jointPins", (v, at) => (v === null ? null : whole(v, at, MIN_JOINT_PINS, MAX_JOINT_PINS))),
    ...(d.pattern === undefined ? {} : { pattern: list(d.pattern, "pattern", readTile, 1) }),
    ...(d.params === undefined ? {} : { params: readParams(d.params) }),
  };
}

function readMesh(json: unknown): PolyMesh {
  const m = fields(json, "mesh", ["vertices", "faces"]);
  return {
    vertices: list(m.vertices, "mesh.vertices", (v, at) => numbers(v, at, 3) as unknown as Vec3, 3),
    faces: list(m.faces, "mesh.faces", (f, at) => list(f, at, (v, corner) => whole(v, corner, 0), 3), 1),
  };
}

function readTile(json: unknown, at: string): PatternTile {
  const t = fields(json, at, ["flat", "folded"]);
  return {
    flat: list(t.flat, `${at}.flat`, (p, corner) => numbers(p, corner, 2) as unknown as Vec2, 3),
    folded: list(t.folded, `${at}.folded`, (p, corner) => numbers(p, corner, 3) as unknown as Vec3, 3),
  };
}

function readPart(json: unknown, at: string): DesignPart {
  const p = fields(json, at, ["id", "footprint", "tile", "pos", "rot"]);
  return {
    id: filled(p.id, `${at}.id`),
    footprint: filled(p.footprint, `${at}.footprint`),
    tile: whole(p.tile, `${at}.tile`, 0),
    pos: numbers(p.pos, `${at}.pos`, 2) as unknown as Vec2,
    rot: number(p.rot, `${at}.rot`),
  };
}

function readNet(json: unknown, at: string): DesignNet {
  const n = fields(json, at, ["name", "color"]);
  return { name: filled(n.name, `${at}.name`), color: text(n.color, `${at}.color`) };
}

function readPad(json: unknown, at: string): DesignPad {
  const p = fields(json, at, ["part", "pad", "net"]);
  return { part: text(p.part, `${at}.part`), pad: filled(p.pad, `${at}.pad`), net: text(p.net, `${at}.net`) };
}

function readParams(json: unknown): Record<string, number> {
  if (!isRecord(json)) fail("params must be an object");
  return Object.fromEntries(Object.entries(json).map(([key, v]) => [key, number(v, `params.${key}`)]));
}

function checkReferences({ mesh, pattern = [], parts, nets, pads }: Design): void {
  mesh.faces.forEach((face, i) => {
    const outside = face.find((v) => v >= mesh.vertices.length);
    if (outside !== undefined) fail(`mesh.faces[${i}] uses vertex ${outside} but there are ${mesh.vertices.length}`);
  });
  pattern.forEach(({ flat, folded }, i) => {
    if (flat.length !== folded.length) fail(`pattern[${i}] has ${flat.length} corners flat and ${folded.length} folded`);
  });
  checkUnique(parts.map((p) => p.id), "parts", "id");
  checkUnique(nets.map((n) => n.name), "nets", "name");
  parts.forEach((p, i) => {
    if (!fabFootprint(p.footprint)) fail(`parts[${i}].footprint "${p.footprint}" is not in the fab library`);
  });
  const partById = new Map(parts.map((p) => [p.id, p]));
  const netNames = new Set(nets.map((n) => n.name));
  const wired = new Set<string>();
  pads.forEach(({ part, pad, net }, i) => {
    const owner = partById.get(part);
    if (!owner) fail(`pads[${i}].part "${part}" is not in the design`);
    if (!netNames.has(net)) fail(`pads[${i}].net "${net}" is not in the design`);
    if (!fabFootprint(owner.footprint)!.pads.some((p) => p.name === pad)) fail(`pads[${i}].pad "${pad}" is not a pad of ${owner.footprint}`);
    const key = JSON.stringify([part, pad]);
    if (wired.has(key)) fail(`pads[${i}] puts pad ${pad} of ${part} on a second net`);
    wired.add(key);
  });
}

function checkUnique(values: readonly string[], listName: string, key: string): void {
  const seen = new Set<string>();
  values.forEach((v, i) => {
    if (seen.has(v)) fail(`${listName}[${i}].${key} "${v}" is used twice`);
    seen.add(v);
  });
}

function fail(what: string): never {
  throw new AppError("parse", `The design cannot be opened: ${what}.`);
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Checks the keys of an object. `at` is empty for the design itself. */
function fields(json: unknown, at: string, required: readonly string[], optional: readonly string[] = []): Record<string, unknown> {
  if (!isRecord(json)) fail(`${at} must be an object`);
  const missing = required.find((key) => !(key in json));
  if (missing !== undefined) fail(`${at === "" ? "" : `${at}.`}${missing} is missing`);
  const unknown = Object.keys(json).find((key) => !required.includes(key) && !optional.includes(key));
  if (unknown !== undefined) fail(`${at === "" ? "it" : at} has an unknown field "${unknown}"`);
  return json;
}

function list<T>(json: unknown, at: string, read: (item: unknown, at: string) => T, atLeast = 0): T[] {
  if (!Array.isArray(json)) fail(`${at} must be a list`);
  if (json.length < atLeast) fail(`${at} must have at least ${atLeast} ${atLeast === 1 ? "entry" : "entries"}`);
  return json.map((item, i) => read(item, `${at}[${i}]`));
}

function numbers(json: unknown, at: string, count: number): number[] {
  if (!Array.isArray(json) || json.length !== count || !json.every((v) => typeof v === "number")) fail(`${at} must be ${count} numbers`);
  return json as number[];
}

function number(json: unknown, at: string): number {
  if (typeof json !== "number") fail(`${at} must be a number`);
  return json;
}

function positive(json: unknown, at: string): number {
  if (number(json, at) <= 0) fail(`${at} must be more than 0`);
  return json as number;
}

function whole(json: unknown, at: string, min: number, max = Infinity): number {
  if (!Number.isInteger(json) || (json as number) < min || (json as number) > max) {
    fail(`${at} must be a whole number from ${min}${max === Infinity ? "" : ` to ${max}`}`);
  }
  return json as number;
}

function text(json: unknown, at: string): string {
  if (typeof json !== "string") fail(`${at} must be text`);
  return json;
}

function filled(json: unknown, at: string): string {
  if (text(json, at) === "") fail(`${at} must not be empty`);
  return json as string;
}
