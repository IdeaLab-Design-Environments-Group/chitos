import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NetFlatView } from "../../src/viewer/net-flat-view.js";
import { applyPose } from "../../src/geometry/fold-pose.js";
import { mixedRouted, mixedUnrouted } from "../fixtures/mixed-scene.js";
import { tailScene } from "../fixtures/tail-scene.js";
import { descendants, installNetDom, routedScene, tilesScene, uninstallNetDom, withAttribute } from "../fixtures/net-dom.js";
import type { MockElement } from "../fixtures/mock-dom.js";

const layer = (view: NetFlatView, name: string): MockElement => withAttribute(view.svg, "data-layer", name)[0]!;
const box = (view: NetFlatView): number[] => view.svg.getAttribute("viewBox")!.split(" ").map(Number);
const drag = (view: NetFlatView, from: number[], to: number[], over = {}): void => {
  const e = { button: 0, pointerId: 1, defaultPrevented: false, ...over };
  const element = view.element as unknown as MockElement;
  element.dispatch("pointerdown", { ...e, clientX: from[0], clientY: from[1] });
  element.dispatch("pointermove", { ...e, clientX: to[0], clientY: to[1] });
  element.dispatch("pointerup", e);
};

describe("NetFlatView", () => {
  beforeEach(() => void installNetDom());
  afterEach(uninstallNetDom);

  it("draws an element per tile, part and pad for picking, before any routing", () => {
    const view = new NetFlatView();
    view.setScene(mixedUnrouted);
    expect(withAttribute(view.svg, "data-tile").map((n) => n.getAttribute("data-tile"))).toEqual(["0", "1", "2", "3"]);
    expect(withAttribute(view.svg, "data-part").map((n) => n.getAttribute("data-part"))).toEqual(["R1", "U1", "TP1"]);
    const u1 = withAttribute(view.svg, "data-part", "U1")[0];
    expect(withAttribute(u1, "data-pad").map((n) => n.getAttribute("data-pad"))).toEqual(["1", "2", "3", "4"]);
    for (const name of ["cables", "holes", "connectors", "spares"]) expect(layer(view, name).children).toHaveLength(0);
  });

  it("shows kiri's 3D-printed tiles from the start: a gap at every hinge", () => {
    const view = new NetFlatView();
    const scene = tilesScene("cube");
    view.setScene(scene);
    const corners = withAttribute(view.svg, "data-tile").map((g) => descendants(g).filter((n) => n.tagName === "polygon")[1]!.getAttribute("points")!.split(" ").length);
    expect(corners).toEqual(scene.faces.map((f) => f.flat.length + f.sides.filter((s) => s.kind === "hinge").length));
  });

  it("writes each part's id", () => {
    const view = new NetFlatView();
    view.setScene(mixedUnrouted);
    expect(descendants(layer(view, "names")).map((n) => n.textContent).filter(Boolean)).toEqual(["R1", "U1", "TP1"]);
  });

  it("draws cables in their net's colour, dashed where they run underneath", () => {
    const view = new NetFlatView();
    view.setScene(mixedRouted);
    const lines = descendants(layer(view, "cables")).filter((n) => n.tagName === "line");
    expect(lines).toHaveLength(7);
    const count = (color: string, dashed: boolean): number =>
      lines.filter((n) => n.getAttribute("stroke") === color && (n.getAttribute("stroke-dasharray") !== null) === dashed).length;
    expect([count("#16a34a", false), count("#16a34a", true), count("#9333ea", false), count("#9333ea", true)]).toEqual([2, 1, 2, 2]);
  });

  it("draws only the holes a cable goes through", () => {
    const view = new NetFlatView();
    view.setScene(mixedRouted);
    expect(layer(view, "holes").children).toHaveLength(4);
  });

  it("draws used connectors and keeps the spare ones hidden until asked for", () => {
    const view = new NetFlatView();
    view.setScene(routedScene("tetra"));
    const housings = (name: string): number => withAttribute(layer(view, name), "data-connector").length;
    expect(housings("connectors")).toBe(3);
    expect(housings("spares")).toBe(3);
    expect(layer(view, "spares").getAttribute("display")).toBe("none");
    view.setLayers({ spares: true, cables: false });
    expect(layer(view, "spares").getAttribute("display")).toBe("inline");
    expect(layer(view, "cables").getAttribute("display")).toBe("none");
  });

  it("outlines all that a leaning male housing covers, its tail holes included", () => {
    const view = new NetFlatView();
    const scene = tailScene((70 * Math.PI) / 180);
    view.setScene(scene);
    const male = descendants(layer(view, "connectors")).find((n) => n.tagName === "polygon")!;
    const xs = male.getAttribute("points")!.split(" ").map((p) => Number(p.split(",")[0]));
    const { female, width, maleHeight, standoff } = scene.result!.pogoConnectors[0]!;
    // the housing's four long edges, seen square on to the male's tile
    const edges = [-width / 2, width / 2].flatMap((side) => [standoff, standoff + maleHeight].map((z) =>
      applyPose(scene.faces[1]!, [female.pos[0] + side, female.pos[1]], -z)[0]));
    expect(Math.min(...xs)).toBeCloseTo(Math.min(...edges), 2);
    expect(Math.max(...xs)).toBeCloseTo(Math.max(...edges), 2);
  });

  it("turns a layer off from its checkbox and keeps it off for the next scene", () => {
    const view = new NetFlatView();
    view.setScene(mixedRouted);
    const box = withAttribute(view.element, "data-toggle", "parts")[0] as MockElement & { checked: boolean };
    expect(box.checked).toBe(true);
    box.checked = false;
    box.dispatch("change");
    expect(layer(view, "parts").getAttribute("display")).toBe("none");
    view.setScene(mixedUnrouted);
    expect(layer(view, "parts").getAttribute("display")).toBe("none");
  });

  it("offers the routed layers only once there is a route", () => {
    const view = new NetFlatView();
    const shown = (): string[] => withAttribute(view.element, "data-toggle").filter((n) => !n.parent!.hidden).map((n) => n.getAttribute("data-toggle")!);
    view.setScene(mixedUnrouted);
    expect(shown()).toEqual(["parts", "names"]);
    view.setScene(mixedRouted);
    expect(shown()).toEqual(["cables", "holes", "connectors", "spares", "parts", "names"]);
  });

  it("maps the pointer to the net, y up", () => {
    const view = new NetFlatView();
    view.setScene(mixedUnrouted);
    expect(view.clientToNet(12, -34)).toEqual([12, 34]);
  });

  it("fits the net, then pans with a drag and zooms about the pointer", () => {
    const view = new NetFlatView();
    view.setScene(mixedUnrouted);
    const [x, y, w, h] = box(view) as [number, number, number, number];
    expect(x).toBeLessThan(0);
    expect(y).toBeLessThan(-60);
    expect(x + w).toBeGreaterThan(140);
    expect(y + h).toBeGreaterThan(30);
    drag(view, [0, 0], [10, 5]);
    expect(box(view)).toEqual([x - 10, y - 5, w, h]);
    (view.element as unknown as MockElement).dispatch("wheel", { clientX: 20, clientY: -20, deltaY: -100, preventDefault() {} });
    const zoomed = box(view) as [number, number, number, number];
    expect(zoomed[2]).toBeLessThan(w);
    expect((20 - zoomed[0]) / zoomed[2]).toBeCloseTo((20 - (x - 10)) / w, 6);
    view.fit();
    expect(box(view)).toEqual([x, y, w, h]);
  });

  it("leaves a drag to whoever claimed the pointer first", () => {
    const view = new NetFlatView();
    view.setScene(mixedUnrouted);
    const before = box(view);
    drag(view, [0, 0], [10, 5], { defaultPrevented: true });
    expect(box(view)).toEqual(before);
  });

  it("keeps the view while a part moves and fits again for other tiles", () => {
    const view = new NetFlatView();
    view.setScene(mixedUnrouted);
    drag(view, [0, 0], [10, 5]);
    const moved = box(view);
    view.setScene({ ...mixedUnrouted, components: mixedUnrouted.components.slice(1) });
    expect(box(view)).toEqual(moved);
    view.setScene(tilesScene("cube"));
    expect(box(view)).not.toEqual(moved);
  });

  it("keeps the overlay and its content on top of every scene", () => {
    const view = new NetFlatView();
    const mark = document.createElement("circle");
    view.overlay.append(mark);
    view.setScene(mixedUnrouted);
    view.setScene(mixedRouted);
    const overlay = view.overlay as unknown as MockElement;
    expect(overlay.children).toEqual([mark]);
    const [net, top] = [view.svg as unknown as MockElement, overlay.parent!];
    expect(top.parent!.children).toEqual([net, top]);
    expect(top.getAttribute("aria-hidden")).toBe("true");
    drag(view, [0, 0], [10, 5]);
    expect(top.getAttribute("viewBox")).toBe(net.getAttribute("viewBox"));
  });

  it("clears when there is nothing to show", () => {
    const view = new NetFlatView();
    view.setScene(mixedRouted);
    view.setScene(null);
    expect(withAttribute(view.svg, "data-tile")).toHaveLength(0);
    expect(withAttribute(view.svg, "data-part")).toHaveLength(0);
  });
});
