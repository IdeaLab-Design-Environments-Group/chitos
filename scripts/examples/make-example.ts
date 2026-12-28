import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DEFAULT_LONGEST_EDGE, DEFAULT_MAX_TILES, MIN_JOINT_PINS, newDesign } from "../../src/model/design-commands.js";
import { quickFill } from "../../src/model/design-fill.js";
import type { Design } from "../../src/model/design.js";
import { CIRCUIT_EXAMPLES, type Example, modelOf, TRACEFORM_1_EXAMPLES } from "../../src/model/examples.js";
import type { TileSet } from "../../src/model/route-result.js";
import { importMesh } from "../../src/pipeline/mesh-import.js";
import { type MadeTiles, makeTiles } from "../../src/services/make-tiles.js";
import { CIRCUITS, placeCircuit } from "./circuits.js";
import { loadCore } from "../load-core.js";
import { modelPictures, type Pictures } from "./model-pictures.js";

const MODELS = resolve(import.meta.dirname, "../../public/examples/models");
/** More than any of the models has flat faces */
const FULL_DETAIL = 120;

/** With five the router has far more cables to try and takes minutes */
const BOARD_PINS = 4;

export interface MadeExample {
  design: Design;
  tiles: TileSet;
  pictures: Pictures;
}

/** Circuits are filled, the Traceform 1.0 models keep every face and have no parts */
export async function makeExample(example: Example): Promise<MadeExample> {
  const { slug, title } = example;
  const file = `${modelOf(example)}.stl`;
  const mesh = await importMesh(file, new Uint8Array(readFileSync(resolve(MODELS, file))));
  const input = { mesh, longestEdge: DEFAULT_LONGEST_EDGE, maxTiles: TRACEFORM_1_EXAMPLES.includes(example) ? FULL_DETAIL : DEFAULT_MAX_TILES };
  const made = JSON.parse(makeTiles(await loadCore(), JSON.stringify(input))) as MadeTiles | { error: string };
  if ("error" in made) throw new Error(`${title}: ${made.error}`);
  const { tiles, pattern } = made;
  const bare = newDesign(title, pattern);
  const circuit = CIRCUITS[slug];
  const design = circuit ? withPins(placeCircuit(bare, tiles.faces, circuit), tiles)
    : CIRCUIT_EXAMPLES.includes(example) ? quickFill(bare, tiles.faces).design
    : bare;
  return { design, tiles, pictures: modelPictures(tiles.faces, pattern) };
}

const withPins = (design: Design, { joints }: TileSet): Design => ({ ...design, jointPins: joints.map((j) => (j.maxPins < MIN_JOINT_PINS ? null : Math.min(BOARD_PINS, j.maxPins))) });
