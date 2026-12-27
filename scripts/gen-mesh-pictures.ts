import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { EXAMPLE_MESHES, TRACEFORM_1_MESHES } from "../src/model/example-meshes.js";
import { examplePictures } from "./example-pictures.js";

const PICTURES = resolve(import.meta.dirname, "../public/examples/pictures");

mkdirSync(PICTURES, { recursive: true });
for (const example of [...EXAMPLE_MESHES, ...TRACEFORM_1_MESHES]) {
  const { folded, flat } = await examplePictures(example);
  writeFileSync(resolve(PICTURES, `${example.slug}.svg`), folded);
  writeFileSync(resolve(PICTURES, `${example.slug}-flat.svg`), flat);
}
