import * as THREE from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cableTitle, stepText } from "../../../src/view/threading-steps.js";
import { ThreadingView } from "../../../src/view/threading-view.js";
import type { ThreadStep } from "../../../src/model/route-result.js";
import { mixedRouted, mixedUnrouted } from "../fixtures/mixed-scene.js";
import { childrenByClass, type MockElement } from "./mock-dom.js";
import { button, descendants, installNetDom, type NetDom, routedScene, uninstallNetDom, withAttribute } from "./net-dom.js";
import { gpu, resetGpu } from "./three-stub.js";

vi.mock("three", async (original) => (await import("./three-stub.js")).threeStub(original as () => Promise<any>));
vi.mock("three/examples/jsm/controls/OrbitControls.js", async () => ({ OrbitControls: (await import("./three-stub.js")).OrbitControls }));

const step = (action: ThreadStep["action"], label: string, side: ThreadStep["side"] = null, length = 0): ThreadStep =>
  ({ action, label, at: { face: 0, pos: [0, 0] }, side, length });

describe("stepText", () => {
  it.each<[ThreadStep, string]>([
    [step("solder", "BT1 PWR pad", "top"), "Solder to BT1 PWR pad"],
    [step("solder", "BT1 GND pad", "bottom"), "Solder to BT1 GND pad from underneath"],
    [step("lay", "hole 4 (top)", "top", 7.44), "Lay on top to hole 4, 7.4 mm"],
    [step("lay", "hole 4 (underside)", "bottom", 3), "Lay underneath to hole 4, 3.0 mm"],
    [step("pass", "hole 4 (underside)"), "Pull through hole 4 to the underside"],
    [step("pass", "hole 4 (top)"), "Pull through hole 4 to the top"],
    [step("solder", "hinge 3 pin 2 (male)", "top"), "Solder to hinge 3 pin 2 (male)"],
    [step("end", "hole 9 (top)"), "Tie off at hole 9"],
  ])("puts a step in plain words", (s, text) => expect(stepText(s)).toBe(text));
});

describe("cableTitle", () => {
  it("names both ends", () => {
    expect(cableTitle({ length: 1, steps: [step("solder", "R1 SIG pad"), step("lay", "U1 SIG pad"), step("solder", "U1 SIG pad")] }))
      .toBe("R1 SIG pad to U1 SIG pad");
  });
});

describe("ThreadingView", () => {
  let dom: NetDom;
  const open = (reducedMotion = true): ThreadingView => {
    dom = installNetDom(reducedMotion);
    const view = new ThreadingView();
    dom.resize(600, 400);
    return view;
  };
  const by = (view: ThreadingView, name: string): MockElement[] => childrenByClass(view.element as unknown as MockElement, name);
  const text = (nodes: MockElement[]): string[] => nodes.map((n) => descendants(n).map((d) => d.textContent).filter(Boolean).join(" "));
  const scrub = (view: ThreadingView, mm: number): void => {
    const range = descendants(view.element).find((n) => n.type === "range")!;
    range.value = String(mm);
    range.dispatch("input");
    dom.frame(0);
  };
  const cables = (): THREE.Object3D[] => {
    const out: THREE.Object3D[] = [];
    (gpu.lastScene as THREE.Scene).traverse((o) => { if (o.name === "cable") out.push(o); });
    return out;
  };

  beforeEach(() => {
    resetGpu();
    vi.stubGlobal("fetch", async () => ({ ok: false }));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    uninstallNetDom();
  });

  it("says what is missing before routing", () => {
    const view = open();
    view.setScene(mixedUnrouted);
    expect(by(view, "net-note")[0]!.hidden).toBe(false);
    expect(by(view, "threading-panes")[0]!.hidden).toBe(true);
    view.setScene(mixedRouted);
    expect(by(view, "net-note")[0]!.hidden).toBe(true);
    expect(by(view, "threading-panes")[0]!.hidden).toBe(false);
  });

  it("lists every net and the chosen net's cables with the current one's steps", () => {
    const view = open();
    view.setScene(mixedRouted);
    expect(by(view, "threading-net").map((n) => text([n])[0])).toEqual(["SIG", "BUS"]);
    expect(by(view, "threading-cable")).toHaveLength(1);
    expect(text(by(view, "threading-step"))).toEqual([
      "Solder to R1 SIG pad", "Lay on top to hole 0, 8.8 mm", "Pull through hole 0 to the underside",
      "Lay underneath to hole 1, 28.6 mm", "Pull through hole 1 to the top", "Lay on top to U1 SIG pad, 23.7 mm", "Solder to U1 SIG pad",
    ]);
    by(view, "threading-net")[1]!.click();
    expect(text(by(view, "threading-step"))[0]).toBe("Solder to R1 BUS pad");
  });

  it("follows the scrubber: step, flat drawing and cable", () => {
    const view = open();
    view.setScene(mixedRouted);
    dom.frame(0);
    scrub(view, 20);
    const now = by(view, "is-now").filter((n) => n.classList.contains("threading-step"));
    expect(text(now)).toEqual(["Lay underneath to hole 1, 28.6 mm"]);
    expect(text(by(view, "threading-caption"))[0]).toBe("Step 4 of 7 Lay underneath to hole 1, 28.6 mm");
    const marked = withAttribute(view.element, "data-run", "now");
    expect(marked).toHaveLength(1);
    expect(marked[0]!.getAttribute("stroke-dasharray")).not.toBeNull();
    const [cable] = cables();
    expect(cable!.children.filter((c) => c.visible).every((c) => c.name === "start")).toBe(true);
    scrub(view, 1e6);
    expect(cable!.children.every((c) => c.visible)).toBe(true);
  });

  it("goes to a cable or a step that is clicked", () => {
    const view = open();
    view.setScene(routedScene("tetra"));
    by(view, "threading-cable")[3]!.click();
    dom.frame(0);
    expect(text(by(view, "threading-caption"))[0]).toContain("Step 1 of 7");
    by(view, "threading-step")[2]!.click();
    dom.frame(0);
    expect(text(by(view, "threading-caption"))[0]).toContain("Pull through hole 1 to the underside");
    expect(cables().filter((c) => c.visible)).toHaveLength(4);
  });

  it("plays at the chosen speed, stops at the end and starts over", () => {
    const view = open();
    view.setScene(mixedRouted);
    const range = descendants(view.element).find((n) => n.type === "range")!;
    dom.frame(0);
    expect(dom.pendingFrames()).toBe(0);
    const speed = descendants(view.element).find((n) => n.tagName === "select")!;
    speed.value = "60";
    button(view.element, "Play").click();
    dom.frame(0);
    dom.frame(100);
    expect(Number(range.value)).toBeCloseTo(6);
    for (let i = 2; i < 40; i++) dom.frame(i * 100);
    expect(range.value).toBe(String((range as any).max));
    expect(dom.pendingFrames()).toBe(0);
    button(view.element, "Play").click();
    expect(Number(range.value)).toBe(0);
    button(view.element, "Pause").click();
    dom.frame(5000);
    expect(dom.pendingFrames()).toBe(0);
  });

  it("plays on its own unless motion is unwanted", () => {
    const view = open(false);
    view.setScene(mixedRouted);
    expect(button(view.element, "Pause")).toBeTruthy();
  });

  it("keeps the chosen net for the next result and copes with it gone", () => {
    const view = open();
    view.setScene(mixedRouted);
    by(view, "threading-net")[1]!.click();
    view.setScene({ ...mixedRouted });
    expect(by(view, "threading-net")[1]!.getAttribute("aria-pressed")).toBe("true");
    view.setScene(routedScene("tetra"));
    expect(by(view, "threading-net")[0]!.getAttribute("aria-pressed")).toBe("true");
    expect(by(view, "threading-cable")).toHaveLength(15);
  });

  it("copes with a net that needs no cable", () => {
    const view = open();
    const result = { ...mixedRouted.result!, threading: [{ net: "SIG", cables: [] }] };
    view.setScene({ ...mixedRouted, result });
    dom.frame(0);
    expect(by(view, "threading-cable")).toHaveLength(0);
    view.setScene({ ...mixedRouted, result: { ...result, threading: [] } });
    expect(by(view, "threading-panes")[0]!.hidden).toBe(true);
  });

  it("frees the GPU on dispose", () => {
    const view = open();
    view.setScene(mixedRouted);
    view.dispose();
    expect(gpu.disposed).toBe(1);
  });
});
