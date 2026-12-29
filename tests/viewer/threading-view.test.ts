import * as THREE from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stanceOf } from "../../src/viewer/solid-stance.js";
import { ThreadingView } from "../../src/viewer/threading-view.js";
import { mixedRouted, mixedUnrouted } from "../fixtures/mixed-scene.js";
import { childrenByClass, type MockElement } from "../fixtures/mock-dom.js";
import { button, descendants, installNetDom, type NetDom, routedScene, stood, uninstallNetDom, withAttribute } from "../fixtures/net-dom.js";
import { gpu, resetGpu } from "../fixtures/three-stub.js";

vi.mock("three", async (original) => (await import("../fixtures/three-stub.js")).threeStub(original as () => Promise<any>));
vi.mock("three/examples/jsm/controls/OrbitControls.js", async () => ({ OrbitControls: (await import("../fixtures/three-stub.js")).OrbitControls }));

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
  const threaded = (): THREE.Mesh[] => {
    const out: THREE.Mesh[] = [];
    (gpu.lastScene as THREE.Scene).traverse((o) => { if (o.name === "threaded") out.push(o as THREE.Mesh); });
    return out;
  };
  /** Drops of solder on the cables drawn so far: one on a cable being laid, two on a finished one */
  const drops = (): number => {
    const solder = new Float32Array(new THREE.Color("#c4c8ce").toArray())[0]!;
    const corners = threaded().map(({ geometry }) => {
      const { count } = geometry.drawRange;
      const colors = geometry.getAttribute("color");
      return Array.from(geometry.index!.array).slice(0, count).filter((v) => colors.getX(v) === solder).length;
    });
    return corners.reduce((sum, n) => sum + n, 0) / new THREE.SphereGeometry(1, 12, 8).index!.count;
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

  it("plays the cable on the solid as its pattern stands it, and keeps every cable on its tile", () => {
    const scene = routedScene("tetra");
    const pattern = stood(scene.faces, new THREE.Quaternion().setFromEuler(new THREE.Euler(2.1, -0.8, 0.6)));
    const view = open();
    const drawn = (upright: boolean): { turn: THREE.Quaternion; tiles: THREE.Matrix4[]; cables: THREE.Matrix4[] } => {
      view.setScene(scene, upright ? pattern : null);
      scrub(view, 60);
      const root = gpu.lastScene as THREE.Scene;
      root.updateMatrixWorld(true);
      const tiles: THREE.Matrix4[] = [];
      root.traverse((o) => { if (o.name === "tile") tiles.push(o.matrixWorld.clone()); });
      return { turn: tiles.length ? new THREE.Quaternion().setFromRotationMatrix(tiles[0]!) : new THREE.Quaternion(), tiles, cables: threaded().map((c) => c.matrixWorld.clone()) };
    };
    const [before, after] = [drawn(false), drawn(true)];
    expect(before.cables.length).toBeGreaterThan(0);
    expect(after.cables).toHaveLength(before.cables.length);
    const lying = new THREE.Matrix4().makeRotationX(Math.PI);
    const moved = new THREE.Matrix4().makeRotationFromQuaternion(stanceOf(pattern).turn).multiply(lying.invert());
    for (const key of ["tiles", "cables"] as const) before[key].forEach((matrix, i) => {
      moved.clone().multiply(matrix).elements.forEach((value, k) => expect(after[key][i]!.elements[k]).toBeCloseTo(value, 4));
    });
    expect(after.turn.angleTo(before.turn)).toBeGreaterThan(0.1);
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
    expect(drops()).toBe(1);
    scrub(view, 1e6);
    expect(drops()).toBe(2);
  });

  it("goes to a cable or a step that is clicked", () => {
    const view = open();
    view.setScene(routedScene("tetra"));
    by(view, "threading-net")[1]!.click();
    by(view, "threading-cable")[1]!.click();
    dom.frame(0);
    expect(text(by(view, "threading-caption"))[0]).toContain("Step 1 of 5");
    by(view, "threading-step")[2]!.click();
    dom.frame(0);
    expect(text(by(view, "threading-caption"))[0]).toContain("Pull through hole 1 to the top");
    expect(drops()).toBe(2 + 1);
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

  it("restarts from the first cable and says how much there is to thread", () => {
    const view = open();
    view.setScene(mixedRouted);
    expect(text(by(view, "threading-total"))).toEqual(["1 cable, 61 mm"]);
    scrub(view, 20);
    button(view.element, "Restart").click();
    expect(Number(descendants(view.element).find((n) => n.type === "range")!.value)).toBe(0);
    expect(button(view.element, "Pause")).toBeTruthy();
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
