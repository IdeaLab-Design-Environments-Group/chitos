import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NetLegend, NetSummary } from "../../src/editor/net-summary.js";
import { mixedRouted, mixedUnrouted } from "../fixtures/mixed-scene.js";
import { childrenByClass, childrenByTag, type MockElement } from "../fixtures/mock-dom.js";
import { descendants, installNetDom, routedScene, tilesScene, uninstallNetDom } from "../fixtures/net-dom.js";

const texts = (nodes: MockElement[]): string[] => nodes.map((n) => descendants(n).map((d) => d.textContent).filter(Boolean).join(" "));
const by = (view: { element: HTMLElement }, name: string): MockElement[] => childrenByClass(view.element as unknown as MockElement, name);
const rows = (view: NetSummary): Record<string, string> => {
  const root = view.element as unknown as MockElement;
  const values = childrenByTag(root, "dd").map((n) => n.textContent);
  return Object.fromEntries(childrenByTag(root, "dt").map((n, i) => [n.textContent, values[i]!]));
};

beforeEach(() => void installNetDom());
afterEach(uninstallNetDom);

describe("NetSummary", () => {
  it("says the design is not routed yet", () => {
    const view = new NetSummary();
    view.setScene(mixedUnrouted);
    expect(texts(by(view, "net-verdict"))).toEqual(["Not routed yet"]);
    expect(rows(view)).toEqual({});
  });

  it("sums up a verified route", () => {
    const view = new NetSummary();
    view.setScene(routedScene("tetra"));
    expect(texts(by(view, "net-verdict"))).toEqual(["Verified"]);
    expect(by(view, "net-verdict")[0]!.className).toContain("is-ok");
    expect(rows(view)).toEqual({ "PWR cable": "359 mm in 15 pieces", "GND cable": "519 mm in 15 pieces", "Holes to drill": "34", Connectors: "3" });
    expect(by(view, "net-message")).toHaveLength(0);
  });

  it("lists what is wrong", () => {
    const view = new NetSummary();
    view.setScene(mixedRouted);
    expect(texts(by(view, "net-verdict"))).toEqual(["Incomplete"]);
    expect(by(view, "net-verdict")[0]!.className).toContain("is-warn");
    expect(rows(view)["Pads left out"]).toBe("1 of 5");
    expect(texts(by(view, "net-message"))).toEqual(["BUS reaches 2 of 3 pads", "BUS: TP1 pad 1 is not reached"]);
    expect(rows(view)["SIG cable"]).toBe("61 mm in 1 piece");
    expect(rows(view)["Holes to drill"]).toBe("4");
  });

  it("names shorts first", () => {
    const view = new NetSummary();
    const result = mixedRouted.result!;
    view.setScene({ ...mixedRouted, result: { ...result, verification: { ok: false, nets: [], shorts: ["SIG touches BUS"], messages: ["other"] } } });
    expect(texts(by(view, "net-verdict"))).toEqual(["Not verified"]);
    expect(rows(view)["Pads left out"]).toBeUndefined();
    expect(texts(by(view, "net-message"))).toEqual(["SIG touches BUS", "other"]);
  });
});

describe("NetLegend", () => {
  const entries = (scene: Parameters<NetLegend["setScene"]>[0]): string[] => {
    const view = new NetLegend();
    view.setScene(scene);
    return texts(by(view, "net-legend-row"));
  };

  it("explains only what is on show", () => {
    expect(entries(tilesScene("tetra"))).toEqual(["Hinge", "Seam"]);
    expect(entries(mixedUnrouted)).toEqual(["SIG", "BUS", "Hinge", "Seam", "Open edge", "Pad"]);
    expect(entries(mixedRouted)).toEqual(["SIG", "BUS", "Cable underneath", "Drilled hole", "Hinge", "Seam", "Open edge", "Pad"]);
    expect(entries(routedScene("tetra"))).toEqual(["PWR", "GND", "Cable underneath", "Drilled hole", "Hinge", "Seam", "Pad", "Magnetic connector"]);
    expect(entries(null)).toEqual([]);
  });
});
