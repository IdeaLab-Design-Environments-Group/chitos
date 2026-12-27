import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DEFAULT_LONGEST_EDGE, DEFAULT_MAX_TILES, newDesign } from "../src/model/design-commands.js";
import { quickFill } from "../src/model/design-fill.js";
import { serializeDesign } from "../src/model/design-io.js";
import { CIRCUIT_EXAMPLES, type Example } from "../src/model/examples.js";
import { importMesh } from "../src/pipeline/mesh-import.js";
import { type MadeTiles, makeTiles } from "../src/services/make-tiles.js";
import { loadCore } from "./load-core.js";
import { modelPictures, type Pictures } from "./model-pictures.js";

const ROOT = resolve(import.meta.dirname, "..");
/** More than any of the models has flat faces */
const FULL_DETAIL = 120;

/** An example's FKLD file and pictures. Circuits are filled, the others keep every face of their model and have no parts. */
export async function makeExample(example: Example): Promise<Pictures & { fkld: string }> {
  const { slug, title } = example;
  const isCircuit = CIRCUIT_EXAMPLES.includes(example);
  const file = `${slug}.stl`;
  const mesh = await importMesh(file, new Uint8Array(readFileSync(resolve(ROOT, "models", file))));
  const input = { mesh, longestEdge: DEFAULT_LONGEST_EDGE, maxTiles: isCircuit ? DEFAULT_MAX_TILES : FULL_DETAIL };
  const made = JSON.parse(makeTiles(await loadCore(), JSON.stringify(input))) as MadeTiles | { error: string };
  if ("error" in made) throw new Error(`${title}: ${made.error}`);
  const { tiles, pattern } = made;
  const bare = newDesign(title, pattern);
  const design = isCircuit ? quickFill(bare, tiles.faces).design : bare;
  return { fkld: `${serializeDesign(design, tiles)}\n`, ...modelPictures(tiles.faces, pattern) };
}
