/** Prints a saved .fkld as input for `core/build/chitos route`: vite-node scripts/router-input.ts lamp.fkld > design.json */
import { readFileSync } from "node:fs";
import { parseDesign, withConnectors } from "../src/model/design-io.js";
import { type MadeTiles, makeTiles } from "../src/services/make-tiles.js";
import { loadCore } from "./load-core.js";

const opened = parseDesign(readFileSync(process.argv[2]!, "utf8"));
const made = JSON.parse(makeTiles(await loadCore(), JSON.stringify({ pattern: opened.design.pattern }))) as MadeTiles | { error: string };
if ("error" in made) throw new Error(made.error);
process.stdout.write(`${JSON.stringify(withConnectors(opened, made.tiles.joints))}\n`);
