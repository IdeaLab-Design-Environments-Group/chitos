import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { CoreFactory, CoreModule } from "../src/engine/core-module.js";
import { type MadeTiles, makeTiles } from "../src/engine/make-tiles.js";

const FOLDER = resolve(import.meta.dirname, "../public/core");
/** Built by `npm run wasm` */
export const CORE = resolve(FOLDER, "chitos.mjs");

let core: Promise<CoreModule> | null = null;

async function create(): Promise<CoreModule> {
  const { default: factory } = await import(/* @vite-ignore */ pathToFileURL(CORE).href) as { default: CoreFactory };
  return factory({ locateFile: (file) => resolve(FOLDER, file) });
}

export const loadCore = (): Promise<CoreModule> => (core ??= create());

/** makeTiles() for the scripts, which stop at an error */
export async function tilesFrom(name: string, input: object): Promise<MadeTiles> {
  const made = JSON.parse(makeTiles(await loadCore(), JSON.stringify(input))) as MadeTiles | { error: string };
  if ("error" in made) throw new Error(`${name}: ${made.error}`);
  return made;
}
