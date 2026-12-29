import * as THREE from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Vec3 } from "../../src/schema/route-result.js";
import { NetFoldedView } from "../../src/viewer/net-folded-view.js";
import { ViewCube } from "../../src/viewer/view-cube.js";
import { mixedUnrouted } from "../fixtures/mixed-scene.js";
import type { MockElement } from "../fixtures/mock-dom.js";
import { descendants, installNetDom, type NetDom, uninstallNetDom, withAttribute } from "../fixtures/net-dom.js";
import { OrbitControls, resetGpu } from "../fixtures/three-stub.js";

vi.mock("three", async (original) => (await import("../fixtures/three-stub.js")).threeStub(original as () => Promise<any>));
vi.mock("three/examples/jsm/controls/OrbitControls.js", async () => ({ OrbitControls: (await import("../fixtures/three-stub.js")).OrbitControls }));

let dom: NetDom;
beforeEach(() => {
  resetGpu();
  dom = installNetDom();
  vi.stubGlobal("fetch", async () => ({ ok: false }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  uninstallNetDom();
});

const named = (root: unknown, name: string): MockElement => withAttribute(root as any, "aria-label", name)[0]!;
const byClass = (root: unknown, name: string): MockElement[] => descendants(root as any).filter((n) => n.className.split(" ").includes(name));

/** A CSS matrix3d as a matrix */
const matrixOf = (node: MockElement): THREE.Matrix4 =>
  new THREE.Matrix4().fromArray(/matrix3d\(([^)]+)\)/.exec(node.attributes.style!)![1]!.split(",").map(Number));

describe("ViewCube", () => {
  const made = () => {
    const on = { look: vi.fn(), orbit: vi.fn(), home: vi.fn() };
    return { on, cube: new ViewCube(on) };
  };

  it("looks from each face, the 12 edges and the 8 corners", () => {
    const { on, cube } = made();
    const zones = byClass(cube.element, "view-cube-zone");
    expect(zones).toHaveLength(54);
    zones.forEach((z) => z.click());
    const count = new Map<string, number>();
    for (const [from] of on.look.mock.calls as [Vec3][]) count.set(from.join(), (count.get(from.join()) ?? 0) + 1);
    expect([1, 2, 3].map((n) => [...count.values()].filter((c) => c === n).length)).toEqual([6, 12, 8]);
    on.look.mockClear();
    named(cube.element, "Front view").click();
    expect(on.look).toHaveBeenCalledWith([0, -1, 0]);
  });

  it("turns the face that is looked at to the viewer, upright and not mirrored", () => {
    const { cube } = made();
    const views: [string, Vec3, Vec3, Vec3][] = [
      ["Front view", [1, 0, 0], [0, 0, 1], [0, -1, 0]],
      ["Right view", [0, 1, 0], [0, 0, 1], [1, 0, 0]],
      ["Top view", [1, 0, 0], [0, 1, 0], [0, 0, 1]],
    ];
    const body = byClass(cube.element, "view-cube-body")[0]!;
    for (const [name, right, up, back] of views) {
      cube.show(right, up, back);
      const face = byClass(cube.element, "view-cube-face").find((f) => descendants(f).includes(named(cube.element, name)))!;
      const seen = matrixOf(body).multiply(matrixOf(face)).elements;
      new THREE.Matrix4().elements.forEach((v, i) => expect(seen[i], name).toBeCloseTo(v, 4));
    }
  });

  it("lights all zones of an edge together", () => {
    const { cube } = made();
    const zones = byClass(cube.element, "view-cube-zone");
    zones[1]!.dispatch("pointerenter");
    expect(zones.filter((z) => z.classList.contains("is-hot"))).toHaveLength(2);
    zones[1]!.dispatch("pointerleave");
    expect(zones.filter((z) => z.classList.contains("is-hot"))).toHaveLength(0);
  });

  it("orbits when dragged, but not when the pointer slips during a click", () => {
    const { on, cube } = made();
    const scene = byClass(cube.element, "view-cube-scene")[0]!;
    const at = (clientX: number, clientY: number) => ({ clientX, clientY, button: 0, pointerId: 1 });
    scene.dispatch("pointermove", at(50, 50));
    scene.dispatch("pointerdown", at(10, 10));
    scene.dispatch("pointermove", at(12, 11));
    expect(on.orbit).not.toHaveBeenCalled();
    scene.dispatch("pointermove", at(30, 10));
    expect(on.orbit).toHaveBeenCalledOnce();
    expect(on.orbit.mock.calls[0]![0]).toBeGreaterThan(0);
    scene.dispatch("pointerup", at(30, 10));
    scene.dispatch("pointermove", at(60, 10));
    expect(on.orbit).toHaveBeenCalledOnce();
  });
});

describe("the view cube on a stage", () => {
  const settle = (): void => {
    for (let i = 1; i < 400 && dom.pendingFrames() > 0; i++) dom.frame(i * 16);
  };
  const from = (): THREE.Vector3 => OrbitControls.last!.camera.position.clone().sub(OrbitControls.last!.target);
  const open = (): NetFoldedView => {
    const view = new NetFoldedView({ viewCube: true });
    dom.resize(600, 400);
    view.setScene(mixedUnrouted);
    settle();
    return view;
  };

  it("is only where it was asked for", () => {
    expect(byClass(new NetFoldedView().element, "view-cube")).toHaveLength(0);
    expect(byClass(open().element, "view-cube")).toHaveLength(1);
  });

  it("turns the camera to a face, keeps it there when the tiles are drawn again, and goes home", () => {
    const view = open();
    const home = from();
    named(view.element, "Right view").click();
    settle();
    expect(from().normalize().angleTo(new THREE.Vector3(1, 0, 0))).toBeLessThan(1e-6);
    view.setScene(mixedUnrouted);
    settle();
    expect(from().normalize().x).toBeCloseTo(1, 6);
    named(view.element, "Home view").click();
    settle();
    expect(from().distanceTo(home)).toBeLessThan(1e-6);
    expect(dom.pendingFrames()).toBe(0);
  });

  it("keeps what the user has moved the camera to, and its distance", () => {
    const view = open();
    const controls = OrbitControls.last!;
    controls.fire("start");
    controls.target.set(5, 6, 7);
    controls.camera.position.set(5, 6, 107);
    named(view.element, "Front view").click();
    settle();
    expect(controls.target.toArray()).toEqual([5, 6, 7]);
    expect(from().distanceTo(new THREE.Vector3(0, -100, 0))).toBeLessThan(1e-6);
  });

  it("takes time to turn unless motion is reduced, and goes the short way", () => {
    dom = installNetDom(false);
    const view = open();
    const start = from().normalize();
    named(view.element, "Back view").click();
    const angles: number[] = [];
    for (let i = 1; i < 100 && dom.pendingFrames() > 0; i++) {
      dom.frame(10000 + i * 16);
      angles.push(from().normalize().angleTo(new THREE.Vector3(0, 1, 0)));
    }
    expect(angles.length).toBeGreaterThan(10);
    expect(angles[0]).toBeCloseTo(start.angleTo(new THREE.Vector3(0, 1, 0)), 1);
    expect(angles.at(-1)).toBeLessThan(1e-6);
    // it starts on the right of the front, so it passes the right side
    expect(angles.every((a, i) => i === 0 || a <= angles[i - 1]! + 1e-6)).toBe(true);
  });

  it("looks from above with the front at the bottom of the screen", () => {
    const view = open();
    named(view.element, "Top view").click();
    settle();
    const { x, y, z } = from().normalize();
    expect(z).toBeGreaterThan(0.99999);
    expect(y).toBeLessThan(0);
    expect(Math.abs(x)).toBeLessThan(1e-9);
  });

  it("orbits with a drag but never over the top", () => {
    const view = open();
    const scene = byClass(view.element, "view-cube-scene")[0]!;
    scene.dispatch("pointerdown", { clientX: 0, clientY: 0, button: 0, pointerId: 1 });
    scene.dispatch("pointermove", { clientX: 0, clientY: 900, button: 0, pointerId: 1 });
    settle();
    expect(from().normalize().z).toBeGreaterThan(0.99999);
  });
});
