import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { CoreFactory, CoreModule } from "../src/services/core-module.js";

const FOLDER = resolve(import.meta.dirname, "../public/core");
/** Built by `npm run wasm` */
export const CORE = resolve(FOLDER, "chitos.mjs");

let core: Promise<CoreModule> | null = null;

async function create(): Promise<CoreModule> {
  const { default: factory } = await import(/* @vite-ignore */ pathToFileURL(CORE).href) as { default: CoreFactory };
  return factory({ locateFile: (file) => resolve(FOLDER, file) });
}

export const loadCore = (): Promise<CoreModule> => (core ??= create());
