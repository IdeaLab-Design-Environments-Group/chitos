/** Prints a saved .fkld as input for `build/chitos route`: vite-node scripts/router-input.ts lamp.fkld > design.json */
import { readFileSync } from "node:fs";
import { parseDesign, withConnectors } from "../src/design/design-io.js";
import { tilesFrom } from "./load-core.js";

const opened = parseDesign(readFileSync(process.argv[2]!, "utf8"));
const { tiles } = await tilesFrom(opened.design.name, { pattern: opened.design.pattern });
process.stdout.write(`${JSON.stringify(withConnectors(opened, tiles.joints))}\n`);
