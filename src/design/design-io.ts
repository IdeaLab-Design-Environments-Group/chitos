/** Designs as FKLD files, with the circuit in FKLD's circuit extension, and the autosaved draft */
import circuit from "fkld/dist/extensions/circuit/index.js";
import { AppError } from "../base/errors.js";
import { DEFAULT_LONGEST_EDGE, MAX_JOINT_PINS, MIN_JOINT_PINS, newDesign } from "./design-commands.js";
import type { Design, PatternTile } from "../schema/design.js";
import { fabFootprint } from "../parts/fab-library.js";
import { edgeOfSide, facesWithoutFlatEdges, type FoldFile, foldPattern, sideOfEdge, type TileSideRef, tilesOfFaces, withLongestSide, withoutStraightCorners } from "./fkld-pattern.js";
import { nextNetColour } from "./net-palette.js";
import type { Joint, RouteResult, TileSet } from "../schema/route-result.js";

const ROUTER = "chitos";
const RESULT_VERSION = 2;
const FKLD_VERSION = "0.1.0";
const DRAFT_KEY = "chitos.draft";

/** File extensions parseDesign reads, without the dot */
export const DESIGN_EXTENSIONS: readonly string[] = ["fkld", "fold", "json"];

export type DraftStorage = Pick<Storage, "getItem" | "setItem">;

export interface OpenedDesign {
  design: Design;
  /** Chosen connector sizes, for withConnectors() once the tiles are joined */
  connectors: readonly (TileSideRef & { pins: number })[];
  result: RouteResult | null;
}

/** `result` is a routing of this very design */
export function serializeDesign(design: Design, { faces, joints }: Pick<TileSet, "faces" | "joints">, result: RouteResult | null = null): string {
  const file: FoldFile = {
    file_spec: 1.2,
    file_creator: "Traceform 2.0",
    file_title: design.name,
    file_classes: ["singleModel"],
    "fkld:meta_fkldSpec": FKLD_VERSION,
    ...foldPattern(design.pattern, faces),
  };
  return JSON.stringify(circuit.set(file, {
    ...circuit.empty(),
    parts: design.parts.map(({ tile, ...part }) => ({ ...part, face: tile })),
    nets: design.nets,
    pads: design.pads,
    connectors: joints.flatMap(({ faceA, sideA }, i) => {
      const pins = design.jointPins[i] ?? null;
      return pins === null ? [] : [{ edge: edgeOfSide(file, { tile: faceA, side: sideA }), pins }];
    }),
    ...(design.params && { params: design.params }),
    ...(result && { routing: { router: ROUTER, result } }),
  }));
}

/** Reads a design, or a bare FKLD or FOLD pattern with its folded form. Throws AppError("parse") naming the first thing wrong. */
export function parseDesign(text: string, name = "design"): OpenedDesign {
  let file: unknown;
  try {
    file = JSON.parse(text);
  } catch (err) {
    throw new AppError("parse", `${name} is not JSON: ${err instanceof Error ? err.message : String(err)}`, err);
  }
  if (!isRecord(file)) throw new AppError("parse", `${name} is not an FKLD file.`);
  if ("pattern" in file || "mesh" in file) return readEarlyDesign(file);
  if (!Array.isArray(file.faces_vertices) || !Array.isArray(file.vertices_coords)) {
    throw new AppError("parse", `${name} is not an FKLD file: it has no pattern.`);
  }
  return readFkld(file as FoldFile, name);
}

function readFkld(file: FoldFile, name: string): OpenedDesign {
  const flat = file.vertices_coords!;
  const folded = file.file_frames?.find((f) => f.frame_classes?.includes("foldedForm"))?.vertices_coords;
  if (!folded || folded.length !== flat.length) fail("it does not say how it looks folded");
  checkGeometry(file, folded);
  const title = typeof file.file_title === "string" && file.file_title !== "" ? file.file_title : name;
  const block = readCircuit(file);
  if (!block) {
    const tiles = withoutStraightCorners(tilesOfFaces(facesWithoutFlatEdges(file), flat, folded));
    return { design: newDesign(title, withLongestSide(tiles, DEFAULT_LONGEST_EDGE)), connectors: [], result: null };
  }
  const design = designOf(title, tilesOfFaces(file.faces_vertices!, flat, folded), block);
  const connectors = block.connectors.map(({ edge, pins }, i) => {
    if (pins < MIN_JOINT_PINS || pins > MAX_JOINT_PINS) fail(`connectors[${i}] has ${pins} pins, not ${MIN_JOINT_PINS} to ${MAX_JOINT_PINS}`);
    return { ...(sideOfEdge(file, edge) ?? fail(`connectors[${i}] is on no tile`)), pins };
  });
  return { design, connectors, result: resultOf(block, design) };
}

function checkGeometry({ vertices_coords = [], edges_vertices = [], faces_vertices = [] }: FoldFile, folded: readonly (readonly number[])[]): void {
  const numbers = (p: unknown, count: number): boolean => Array.isArray(p) && p.length >= count && p.every(Number.isFinite);
  const vertex = (v: unknown): boolean => Number.isInteger(v) && (v as number) >= 0 && (v as number) < vertices_coords.length;
  const check = (list: readonly unknown[], what: string, ok: (item: unknown) => boolean): void => {
    const bad = list.findIndex((item) => !ok(item));
    if (bad >= 0) fail(`${what} ${bad} is damaged`);
  };
  if (faces_vertices.length === 0) fail("it has no faces");
  check(vertices_coords, "vertex", (p) => numbers(p, 2));
  check(folded, "folded vertex", (p) => numbers(p, 3));
  check(edges_vertices, "edge", (e) => Array.isArray(e) && e.length === 2 && e.every(vertex));
  check(faces_vertices, "face", (f) => Array.isArray(f) && f.length >= 3 && f.every(vertex));
}

function readCircuit(file: object): circuit.Circuit | null {
  const [problem] = circuit.validate(file);
  if (problem) fail(problem.replace(/^meta_circuit\.?/, "its circuit has "));
  return circuit.get(file);
}

function designOf(name: string, pattern: readonly PatternTile[], block: circuit.Circuit): Design {
  const parts = block.parts.map(({ id, footprint, face, pos, rot }) => ({ id, footprint, tile: face, pos, rot }));
  const nets = block.nets.reduce<{ name: string; color: string }[]>((all, net) => [...all, { name: net.name, color: net.color ?? nextNetColour(all.map((n) => n.color)) }], []);
  parts.forEach((p) => {
    if (!fabFootprint(p.footprint)) fail(`the footprint "${p.footprint}" of ${p.id} is not in the fab library`);
  });
  block.pads.forEach(({ part, pad }) => {
    const { footprint } = parts.find((p) => p.id === part)!;
    if (!fabFootprint(footprint)!.pads.some((p) => p.name === pad)) fail(`${footprint} (${part}) has no pad "${pad}"`);
  });
  return { ...newDesign(name, pattern), parts, nets, pads: block.pads.map(({ part, pad, net }) => ({ part, pad, net })), ...(block.params && { params: block.params }) };
}

/** Another router's result, or one of another version, is left aside: the design can be routed again */
function resultOf({ routing }: circuit.Circuit, { pattern }: Design): RouteResult | null {
  if (routing?.router !== ROUTER) return null;
  const result = routing.result as RouteResult;
  const lists = [result.faces, result.joints, result.nets, result.holes, result.pogoPairs, result.pogoConnectors, result.threading];
  return (result.version as number) === RESULT_VERSION && lists.every(Array.isArray) && result.faces.length === pattern.length ? result : null;
}

/** Designs saved before they were FKLD files. Their solid lies on its first tile. */
function readEarlyDesign(json: Record<string, unknown>): OpenedDesign {
  if (!Array.isArray(json.pattern)) fail("it was saved without its tiles by an early version. Open its model file again");
  const pattern = (json.pattern as PatternTile[]).map(({ flat, folded }) => ({ flat, folded: folded.map(([x, y, z]) => [x, -y, -z] as const) }));
  const { parts, nets, pads, params, jointPins } = json as unknown as Design;
  const block = readCircuit({
    faces_vertices: pattern,
    [circuit.KEY]: { ...circuit.empty(), parts: parts.map(({ tile, ...part }) => ({ ...part, face: tile })), nets, pads, ...(params && { params }) },
  })!;
  return { design: { ...designOf(String(json.name), pattern, block), jointPins }, connectors: [], result: null };
}

/** Puts the chosen connector sizes on the joints their sides belong to */
export function withConnectors({ design, connectors }: OpenedDesign, joints: readonly Joint[]): Design {
  if (connectors.length === 0) return design;
  const pinsAt = new Map(connectors.map(({ tile, side, pins }) => [`${tile} ${side}`, pins]));
  const jointPins = joints.map((j) => pinsAt.get(`${j.faceA} ${j.sideA}`) ?? pinsAt.get(`${j.faceB} ${j.sideB}`) ?? null);
  while (jointPins.at(-1) === null) jointPins.pop();
  return { ...design, jointPins };
}

/** Throws AppError("io") if the browser has no room for it. */
export function saveDraft(storage: DraftStorage, design: Design, tiles: TileSet, result: RouteResult | null = null): void {
  try {
    storage.setItem(DRAFT_KEY, serializeDesign(design, tiles, result));
  } catch (err) {
    throw new AppError("io", "The design is too large to autosave in this browser, save it to a file.", err);
  }
}

/** The autosaved design, or null. Throws like parseDesign if it is damaged. */
export function loadDraft(storage: DraftStorage): OpenedDesign | null {
  const text = storage.getItem(DRAFT_KEY);
  return text === null ? null : parseDesign(text);
}

function fail(what: string): never {
  throw new AppError("parse", `The design cannot be opened: ${what}.`);
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
