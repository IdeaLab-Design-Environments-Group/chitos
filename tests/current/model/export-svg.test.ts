import { describe, expect, it } from "vitest";
import { drillings } from "../../../src/model/export-drill.js";
import { drillSvg } from "../../../src/model/export-svg.js";
import type { NetScene } from "../../../src/model/net-scene.js";
import type { Design } from "../../../src/model/design.js";
import { jointScene } from "../fixtures/joint-scene.js";
import { mixedRouted, mixedUnrouted } from "../fixtures/mixed-scene.js";
import { corners, everyNode, layer, readSvg, type SvgNode, texts } from "../fixtures/svg-reader.js";
import { routedScene } from "../view/net-dom.js";

const design = (name = "lamp"): Design =>
  ({ version: 1, name, mesh: { vertices: [], faces: [] }, longestEdge: 60, maxTiles: 10, parts: [], nets: [], pads: [], jointPins: [] });
const draw = (scene: NetScene, name?: string): SvgNode => readSvg(drillSvg({ design: design(name), scene }));
const circles = (node: SvgNode): Record<string, string>[] => everyNode(node).filter((n) => n.tag === "circle").map((n) => n.attributes);
const LAYERS = ["tiles", "hinges", "seams", "cable-holes", "tail-holes", "parts", "pads", "housings", "labels", "hole-numbers", "notes"];

describe("drillSvg", () => {
  it("is drawn in millimetres", () => {
    const { attributes } = draw(mixedRouted);
    const [x, y, width, height] = attributes.viewBox!.split(" ").map(Number);
    expect([x, y]).toEqual([0, 0]);
    expect(attributes.width).toBe(`${width}mm`);
    expect(attributes.height).toBe(`${height}mm`);
    expect(width).toBeGreaterThan(140);
  });

  it("keeps every sheet inside the page, at true size and not mirrored", () => {
    const svg = draw(mixedRouted);
    const { viewBox } = svg.attributes;
    const [, , width, height] = viewBox!.split(" ").map(Number) as [number, number, number, number];
    const outlines = layer(svg, "tiles").children.map(corners);
    expect(outlines).toHaveLength(4);
    for (const [x, y] of outlines.flat()) expect(x > 0 && x < width && y > 0 && y < height).toBe(true);
    // the L is 60 by 60 less its gaps, and its missing corner is at the top right
    const xs = outlines[0]!.map((p) => p[0]);
    const ys = outlines[0]!.map((p) => p[1]);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(58.4, 2);
    const inner = outlines[0]![3]!;
    expect(outlines[0]!.some(([x, y]) => x > inner[0] && y > inner[1])).toBe(true);
    expect(outlines[0]!.some(([x, y]) => x > inner[0] + 1 && y < inner[1] - 1)).toBe(false);
    expect(Math.min(...ys)).toBeLessThan(inner[1] - 20);
  });

  it("has a named layer for each kind of line, in a colour of its own", () => {
    const svg = draw(routedScene("tetra"));
    const strokes = LAYERS.map((id) => layer(svg, id).attributes).filter((a) => a.stroke && a.stroke !== "none").map((a) => a.stroke);
    expect(new Set(strokes).size).toBe(strokes.length);
    expect(strokes.length).toBeGreaterThanOrEqual(8);
    for (const id of LAYERS) {
      expect(layer(svg, id).attributes["inkscape:groupmode"]).toBe("layer");
      expect(layer(svg, id).attributes["inkscape:label"]).toBeTruthy();
    }
  });

  it("marks every hole at its drill size", () => {
    const scene = routedScene("tetra");
    const drilled = scene.result!.holes.filter((h) => h.through).length;
    const svg = draw(scene);
    const cables = circles(layer(svg, "cable-holes"));
    expect(drilled).toBeGreaterThan(0);
    expect(cables).toHaveLength(drilled);
    expect(cables.every((c) => Number(c.r) === 0.885)).toBe(true);
    const pins = scene.result!.pogoConnectors.filter((c) => c.used).reduce((n, c) => n + c.pins, 0);
    const tails = circles(layer(svg, "tail-holes"));
    expect(tails.map((c) => Number(c.r)).sort()).toEqual([...Array(pins).fill(0.4), ...Array(pins).fill(0.5)]);
    expect(drillings(scene)).toHaveLength(drilled + 2 * pins);
  });

  it("leaves out holes that no cable goes through", () => {
    expect(circles(layer(draw(mixedRouted), "cable-holes"))).toHaveLength(4);
    expect(texts(layer(draw(mixedRouted), "hole-numbers"))).toEqual(["0", "1", "2", "3"]);
  });

  it("puts a hole where it is on the tile", () => {
    const svg = draw(mixedRouted);
    const [left, bottom] = [Math.min(...corners(layer(svg, "tiles").children[0]!).map((p) => p[0])), Math.max(...corners(layer(svg, "tiles").children[0]!).map((p) => p[1]))];
    const hole = circles(layer(svg, "cable-holes"))[0]!;
    expect(Number(hole.cx) - left).toBeCloseTo(8 - 0.8, 2);
    expect(bottom - Number(hole.cy)).toBeCloseTo(38 - 0.8, 2);
  });

  it("draws hinges and seams once each", () => {
    const svg = draw(mixedRouted);
    expect(layer(svg, "hinges").children).toHaveLength(2);
    // the two sides of a seam lie apart in the flat net
    expect(layer(svg, "seams").children).toHaveLength(2);
  });

  it("names parts, pads, tiles and joints, all upright", () => {
    const svg = draw(mixedRouted);
    const labels = texts(layer(svg, "labels"));
    for (const name of ["R1", "U1", "TP1", "tile 0", "tile 3", "hinge 1", "hinge 2", "seam 1"]) expect(labels).toContain(name);
    expect(labels.filter((l) => l === "seam 1")).toHaveLength(2);
    for (const node of everyNode(svg).filter((n) => n.tag === "text")) {
      const turn = Number(/rotate\((-?[\d.]+)/.exec(node.attributes.transform ?? "")?.[1] ?? 0);
      expect(Math.abs(turn)).toBeLessThanOrEqual(90);
      expect(node.attributes.transform ?? "").not.toMatch(/scale|matrix/);
    }
    expect(layer(svg, "parts").children.map((n) => n.attributes.id)).toEqual(["part-R1", "part-U1", "part-TP1"]);
    expect(layer(svg, "pads").children.map((n) => n.attributes.id)).toContain("pad-R1-1");
  });

  it("outlines both housings of each connector in use and says which joint they are for", () => {
    const svg = draw(jointScene((70 * Math.PI) / 180));
    expect(layer(svg, "housings").children.map((n) => n.attributes.id)).toEqual(["hinge-1-male", "hinge-1-female"]);
    expect(texts(layer(svg, "labels"))).toEqual(expect.arrayContaining(["hinge 1 male", "hinge 1 female"]));
  });

  it("says which side it shows and carries a line to check the scale", () => {
    const notes = layer(draw(mixedRouted), "notes");
    expect(texts(notes).join(" ")).toMatch(/seen from the top \(outer\) side/i);
    const scale = everyNode(notes).find((n) => n.attributes.id === "scale-50mm")!.attributes;
    expect(Number(scale.x2) - Number(scale.x1)).toBeCloseTo(50, 6);
  });

  it("leaves lines that are not drawn out of the key", () => {
    const key = texts(layer(draw(mixedRouted), "notes"));
    expect(key).toContain("Cable holes, drill 1.77 mm");
    expect(key.filter((t) => /^Connector/.test(t))).toEqual([]);
  });

  it("gives the drill sizes in the key", () => {
    const key = texts(layer(draw(routedScene("tetra")), "notes"));
    expect(key).toContain("Cable holes, drill 1.77 mm");
    expect(key).toContain("Connector tail holes, drill 0.8 and 1 mm");
  });

  it("has no holes before routing", () => {
    const svg = draw(mixedUnrouted);
    expect(circles(layer(svg, "cable-holes"))).toEqual([]);
    expect(layer(svg, "tiles").children).toHaveLength(4);
    expect(texts(layer(svg, "notes")).join(" ")).toMatch(/not routed/i);
  });

  it("escapes names", () => {
    expect(texts(layer(draw(mixedRouted, 'a <b> & "c"'), "notes")).join(" ")).toContain('a <b> & "c"');
  });
});
