import { describe, expect, it } from "vitest";
import { threadingGuideHtml } from "../../src/fabrication/export-guide.js";
import { cutLength } from "../../src/fabrication/export-lists.js";
import type { NetScene } from "../../src/design/net-scene.js";
import { stepText } from "../../src/threading/threading-steps.js";
import { mixedRouted, mixedUnrouted } from "../fixtures/mixed-scene.js";
import { corners, everyNode, readMarkup, type SvgNode, texts } from "../fixtures/svg-reader.js";
import { routedScene } from "../fixtures/net-dom.js";

const guide = (scene: NetScene, name = "lamp"): SvgNode => readMarkup(threadingGuideHtml({ design: { name }, scene }));
const all = (node: SvgNode, tag: string, className?: string): SvgNode[] =>
  everyNode(node).filter((n) => n.tag === tag && (className === undefined || n.attributes.class === className));
const words = (node: SvgNode): string => everyNode(node).map((n) => n.text).join(" ");

describe("threadingGuideHtml", () => {
  it("has a section for each net and a card for each of its cables", () => {
    const scene = routedScene("tetra");
    const sections = all(guide(scene), "section");
    expect(sections.map((s) => words(all(s, "h2")[0]!).trim())).toEqual(["PWR", "GND"]);
    expect(sections.map((s) => all(s, "article").length)).toEqual(scene.result!.threading.map((t) => t.cables.length));
  });

  it("numbers the steps in the words of the threading view", () => {
    const [sig] = all(guide(mixedRouted), "article");
    const { steps } = mixedRouted.result!.threading[0]!.cables[0]!;
    expect(all(all(sig!, "ol")[0]!, "li").map((n) => n.text)).toEqual(steps.map(stepText));
  });

  it("says how long to cut each cable", () => {
    const { result } = mixedRouted;
    const cut = cutLength(result!.threading[0]!.cables[0]!, result!.params);
    expect(words(all(guide(mixedRouted), "article")[0]!)).toContain(`Cut ${cut} mm`);
  });

  it("draws the cable on its tile, dashed where it is underneath", () => {
    const [sig] = all(guide(mixedRouted), "article");
    const [drawing] = all(sig!, "svg");
    const runs = all(drawing!, "line", "run");
    expect(runs.map((n) => n.attributes["stroke-dasharray"] !== undefined)).toEqual([false, true, false]);
    expect(new Set(runs.map((n) => n.attributes.stroke))).toEqual(new Set(["#16a34a"]));
    // the L-shaped tile only
    expect(all(drawing!, "polygon", "tile")).toHaveLength(1);
    expect(corners(all(drawing!, "polygon", "tile")[0]!)).toHaveLength(6);
    expect(texts(drawing!)).toEqual(expect.arrayContaining(["R1", "U1", "0", "1"]));
  });

  it("names the connector pin a cable ends on", () => {
    const toPin = all(guide(routedScene("tetra")), "article").find((card) => / to (hinge|seam) \d pin \d \((fe)?male\)$/.test(words(all(card, "h3")[0]!).trim()))!;
    const [pin] = /(hinge|seam) \d pin \d(?= \((fe)?male\)\s*$)/.exec(words(all(toPin, "h3")[0]!))!;
    expect(texts(toPin)).toContain(pin);
  });

  it("shows where a net's cables are on the whole net", () => {
    const scene = routedScene("tetra");
    const [section] = all(guide(scene), "section");
    const [overview] = all(section!, "svg", "overview");
    expect(all(overview!, "polygon", "tile")).toHaveLength(4);
    expect(texts(overview!)).toEqual(scene.result!.threading[0]!.cables.map((_, i) => String(i + 1)));
  });

  it("is one file that needs nothing else and prints on paper", () => {
    const html = threadingGuideHtml({ design: { name: "lamp" }, scene: routedScene("cube") });
    expect(html).toMatch(/^<!doctype html>/);
    expect(html).not.toMatch(/<script|<link|<img|@import|url\(|https?:(?!\/\/www\.w3\.org)/);
    expect(html).toContain("@page");
    expect(html).toContain("break-inside: avoid");
  });

  it("warns when the routing did not pass its check", () => {
    expect(words(guide(mixedRouted))).toContain("BUS: TP1 pad 1 is not reached");
    expect(all(guide(routedScene("tetra")), "p", "warning")).toHaveLength(0);
  });

  it("escapes names", () => {
    const net = '<img src=x> & "V"';
    const threading = [{ ...mixedRouted.result!.threading[0]!, net }];
    const page = guide({ ...mixedRouted, result: { ...mixedRouted.result!, threading }, colors: { [net]: '"><b' } }, "<b>lamp</b>");
    expect(words(all(page, "h1")[0]!)).toBe("<b>lamp</b>: threading guide");
    expect(all(page, "img")).toHaveLength(0);
    expect(words(all(page, "h2")[0]!)).toContain(net);
  });

  it("says so when there is nothing to thread yet", () => {
    const page = guide(mixedUnrouted);
    expect(all(page, "section")).toHaveLength(0);
    expect(words(page)).toMatch(/not routed/i);
  });
});
