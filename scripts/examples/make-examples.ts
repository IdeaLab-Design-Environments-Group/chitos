import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseDesign, serializeDesign } from "../../src/model/design-io.js";
import type { Design } from "../../src/model/design.js";
import { BOARD_EXAMPLES, CIRCUIT_EXAMPLES, modelOf, TRACEFORM_1_EXAMPLES } from "../../src/model/examples.js";
import type { RouteResult } from "../../src/model/route-result.js";
import { makeExample, type MadeExample } from "./make-example.js";

const EXAMPLES = resolve(import.meta.dirname, "../../public/examples");
const ROUTER = resolve(import.meta.dirname, "../../core/build/chitos");

/** The routing in the example's file if that is still of this design, since routing takes up to a few minutes */
function routingOf(path: string, { design, tiles }: MadeExample): RouteResult {
  if (existsSync(path)) {
    const text = readFileSync(path, "utf8");
    const { result } = parseDesign(text);
    if (result && text === `${serializeDesign(design, tiles, result)}\n`) return result;
  }
  return route(design);
}

function route(design: Design): RouteResult {
  const folder = mkdtempSync(join(tmpdir(), "chitos-"));
  try {
    const [input, output] = [join(folder, "design.json"), join(folder, "result.json")];
    writeFileSync(input, JSON.stringify(design));
    // exits with 1 when the result is not verified
    execFileSync(ROUTER, ["route", input, output], { stdio: ["ignore", "ignore", "inherit"] });
    return JSON.parse(readFileSync(output, "utf8")) as RouteResult;
  } finally {
    rmSync(folder, { recursive: true });
  }
}

mkdirSync(resolve(EXAMPLES, "pictures"), { recursive: true });
for (const example of [...CIRCUIT_EXAMPLES, ...BOARD_EXAMPLES, ...TRACEFORM_1_EXAMPLES]) {
  const made = await makeExample(example);
  const path = resolve(EXAMPLES, `${example.slug}.fkld`);
  const result = made.design.parts.length > 0 ? routingOf(path, made) : null;
  writeFileSync(path, `${serializeDesign(made.design, made.tiles, result)}\n`);
  writeFileSync(resolve(EXAMPLES, "pictures", `${modelOf(example)}.svg`), made.pictures.folded);
  writeFileSync(resolve(EXAMPLES, "pictures", `${modelOf(example)}-flat.svg`), made.pictures.flat);
}
