/// <reference types="vite/client" />
import { AppError } from "../core/errors.js";

const FILES = import.meta.glob<string>("/core/footprints/fab/*.kicad_mod", { query: "?raw", import: "default" });

/** The .kicad_mod texts of these fab footprints by name. Each is fetched the first time it is used. */
export async function loadFootprints(names: readonly string[]): Promise<Record<string, string>> {
  const entries = [...new Set(names)].map(async (name) => {
    const load = FILES[`/core/footprints/fab/${name}.kicad_mod`];
    if (!load) throw new AppError("io", `There is no fab footprint called ${name}.`);
    return [name, await load()] as const;
  });
  return Object.fromEntries(await Promise.all(entries));
}
