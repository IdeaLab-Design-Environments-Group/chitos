import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { CIRCUIT_EXAMPLES, TRACEFORM_1_EXAMPLES } from "../src/model/examples.js";
import { makeExample } from "./make-example.js";

const EXAMPLES = resolve(import.meta.dirname, "../public/examples");

mkdirSync(resolve(EXAMPLES, "pictures"), { recursive: true });
for (const example of [...CIRCUIT_EXAMPLES, ...TRACEFORM_1_EXAMPLES]) {
  const { fkld, folded, flat } = await makeExample(example);
  writeFileSync(resolve(EXAMPLES, `${example.slug}.fkld`), fkld);
  writeFileSync(resolve(EXAMPLES, "pictures", `${example.slug}.svg`), folded);
  writeFileSync(resolve(EXAMPLES, "pictures", `${example.slug}-flat.svg`), flat);
}
