import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { describe, expect, it } from "vitest";

const read = (path: string): unknown => JSON.parse(readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8"));
const compile = (name: string) => new Ajv({ allErrors: true, strict: false }).compile(read(`schema/${name}.schema.json`) as object);

describe("router contracts", () => {
  it.each(["tetra", "cube"])("%s fixtures match the result and tiles schemas", (shape) => {
    for (const kind of ["result", "tiles"]) {
      const validate = compile(kind);
      validate(read(`tests/current/fixtures/${shape}-${kind}.json`));
      expect(validate.errors ?? []).toEqual([]);
    }
  });

  it("rejects a design with an unknown key", () => {
    const validate = compile("design");
    const design = {
      version: 1, name: "t", mesh: { vertices: [[0, 0, 0], [1, 0, 0], [0, 1, 0]], faces: [[0, 1, 2]] },
      longestEdge: 70, maxTiles: 12, parts: [], nets: [], pads: [], jointPins: [],
    };
    expect(validate(design)).toBe(true);
    expect(validate({ ...design, extra: 1 })).toBe(false);
  });
});
