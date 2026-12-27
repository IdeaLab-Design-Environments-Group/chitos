import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { newDesign } from "../src/model/design-commands.js";
import type { ExampleMesh } from "../src/model/example-meshes.js";
import type { TileSet } from "../src/model/route-result.js";
import { importMesh } from "../src/pipeline/mesh-import.js";
import type { CoreFactory, CoreModule } from "../src/services/core-module.js";
import { makeTiles } from "../src/services/make-tiles.js";
import { meshPictures, type Pictures } from "./mesh-pictures.js";

const PUBLIC = resolve(import.meta.dirname, "../public");
/** Built by `npm run wasm` */
export const CORE = resolve(PUBLIC, "core/chitos.mjs");

let core: Promise<CoreModule> | null = null;

const loadCore = async (): Promise<CoreModule> => {
  const { default: create } = await import(/* @vite-ignore */ pathToFileURL(CORE).href) as { default: CoreFactory };
  return create({ locateFile: (file) => resolve(PUBLIC, "core", file) });
};

/** An example as the app opens it, folded and flat */
export async function examplePictures({ title, file, maxTiles: most }: ExampleMesh): Promise<Pictures> {
  const mesh = await importMesh(file, new Uint8Array(readFileSync(resolve(PUBLIC, "examples", file))));
  const { longestEdge, maxTiles } = newDesign(title, mesh);
  const tiles = JSON.parse(makeTiles(await (core ??= loadCore()), JSON.stringify({ mesh, longestEdge, maxTiles: most ?? maxTiles }))) as TileSet | { error: string };
  if ("error" in tiles) throw new Error(`${title}: ${tiles.error}`);
  return meshPictures(tiles.faces, mesh);
}
