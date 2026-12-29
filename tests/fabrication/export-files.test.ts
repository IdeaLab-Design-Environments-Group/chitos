import { describe, expect, it } from "vitest";
import type { Design } from "../../src/schema/design.js";
import { parseDesign } from "../../src/design/design-io.js";
import { exportFiles, fileStem } from "../../src/fabrication/export-files.js";
import { tilesStl } from "../../src/fabrication/export-solid.js";
import { mixedRouted, mixedUnrouted } from "../fixtures/mixed-scene.js";

const design: Design = {
  version: 1, name: "Night light", pattern: mixedRouted.faces.map(({ flat, folded }) => ({ flat, folded })), parts: [], nets: [], pads: [], jointPins: [],
};
const names = (scene: typeof mixedRouted) => exportFiles({ design, scene }).map((f) => f.filename);

describe("fileStem", () => {
  it.each([
    ["Night light", "Night-light"],
    ["  a/b\\c:d*?  ", "a-b-c-d"],
    ["../../etc/passwd", "etc-passwd"],
    ["Gece lambası 2", "Gece-lambası-2"],
    ["", "design"],
    ["***", "design"],
  ])("turns %j into %j", (name, stem) => expect(fileStem(name)).toBe(stem));

  it("keeps long names short", () => expect(fileStem("x".repeat(300))).toHaveLength(60));
});

describe("exportFiles", () => {
  it("names every file after the design", () => {
    expect(names(mixedRouted)).toEqual([
      "Night-light-tiles.svg", "Night-light-tiles.stl", "Night-light-parts.csv", "Night-light-cables.csv", "Night-light-threading.html", "Night-light.fkld",
    ]);
  });

  it("makes each file when asked", () => {
    const [svg, stl, parts, cables, guide, json] = exportFiles({ design, scene: mixedRouted }).map((f) => f.content());
    expect(svg).toMatch(/<svg/);
    expect(stl).toEqual(tilesStl({ design, scene: mixedRouted }));
    expect(parts).toMatch(/^\uFEFFKind,/);
    expect(cables).toMatch(/^\uFEFFCable,/);
    expect(guide).toMatch(/^<!doctype html>/);
    expect(parseDesign(json as string)).toMatchObject({ design, result: mixedRouted.result });
  });

  it("holds back what is only cables until there are some", () => {
    const files = exportFiles({ design, scene: mixedUnrouted });
    expect(files.filter((f) => f.blocked).map((f) => f.filename)).toEqual(["Night-light-cables.csv", "Night-light-threading.html"]);
    expect(files.filter((f) => f.blocked).every((f) => /route/i.test(f.blocked!))).toBe(true);
    expect(exportFiles({ design, scene: mixedRouted }).some((f) => f.blocked)).toBe(false);
  });

  it("says what the tiles and the parts list lack before routing", () => {
    const line = (scene: typeof mixedRouted, end: string) => exportFiles({ design, scene }).find((f) => f.filename.endsWith(end))!.about;
    for (const end of [".svg", ".stl", "parts.csv"]) {
      expect(line(mixedUnrouted, end)).toMatch(/until it is routed/);
      expect(line(mixedRouted, end)).not.toMatch(/routed/);
    }
  });
});
