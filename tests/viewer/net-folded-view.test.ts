import * as THREE from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NetFoldedView } from "../../src/viewer/net-folded-view.js";
import { mixedRouted, mixedUnrouted } from "../fixtures/mixed-scene.js";
import type { MockElement } from "../fixtures/mock-dom.js";
import { button, descendants, installNetDom, type NetDom, stood, tilesScene, uninstallNetDom, withAttribute } from "../fixtures/net-dom.js";
import { gpu, OrbitControls, resetGpu } from "../fixtures/three-stub.js";

vi.mock("three", async (original) => (await import("../fixtures/three-stub.js")).threeStub(original as () => Promise<any>));
vi.mock("three/examples/jsm/controls/OrbitControls.js", async () => ({ OrbitControls: (await import("../fixtures/three-stub.js")).OrbitControls }));

const slider = (view: NetFoldedView): MockElement => descendants(view.element).find((n) => n.type === "range")!;
const fold = (view: NetFoldedView): number => Number(slider(view).value) / 100;
const count = (name: string): number => {
  let n = 0;
  (gpu.lastScene as THREE.Scene).traverse((o) => { if (o.name === name && o.visible) n++; });
  return n;
};
/** z range of the drawn tiles in the model's own frame */
const height = (): number => {
  const box = new THREE.Box3();
  (gpu.lastScene as THREE.Scene).traverse((o) => { if (o.name === "tile") box.expandByObject(o, true); });
  return box.max.z - box.min.z;
};

describe("NetFoldedView", () => {
  let dom: NetDom;
  const settle = (from = 0): void => {
    for (let i = 1; i < 400 && dom.pendingFrames() > 0; i++) dom.frame(from + i * 16);
  };
  const open = (reducedMotion = true): NetFoldedView => {
    dom = installNetDom(reducedMotion);
    return new NetFoldedView();
  };

  beforeEach(() => {
    resetGpu();
    vi.stubGlobal("fetch", async () => ({ ok: false }));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    uninstallNetDom();
  });

  it("starts the GPU and draws only while it has a size", () => {
    const view = open();
    view.setScene(mixedUnrouted);
    settle();
    expect([gpu.renderers, gpu.draws]).toEqual([0, 0]);
    dom.resize(600, 400);
    settle();
    expect(gpu.renderers).toBe(1);
    const drawn = gpu.draws;
    expect(drawn).toBeGreaterThan(0);
    dom.resize(0, 0);
    view.setScene(mixedRouted);
    view.setFold(0.5);
    settle();
    expect(gpu.draws).toBe(drawn);
    dom.resize(600, 400);
    settle();
    expect(gpu.draws).toBeGreaterThan(drawn);
  });

  it("stops drawing once nothing moves", () => {
    const view = open();
    dom.resize(600, 400);
    view.setScene(mixedRouted);
    settle();
    expect(dom.pendingFrames()).toBe(0);
  });

  it("folds as the slider moves and says how far", () => {
    const view = open();
    dom.resize(600, 400);
    view.setScene(mixedUnrouted);
    settle();
    expect(slider(view).value).toBe("100");
    expect(height()).toBeGreaterThan(20);
    slider(view).value = "0";
    slider(view).dispatch("input");
    settle();
    expect(height()).toBeCloseTo(1.5, 6);
    expect(fold(view)).toBe(0);
  });

  it("shows the solid the way its pattern stands it", () => {
    const view = open();
    dom.resize(600, 400);
    const scene = tilesScene("tetra");
    view.setScene(scene);
    settle();
    expect(height()).toBeGreaterThan(56);
    // on an edge, so it is lower: edge / sqrt(2) and not edge * sqrt(2/3)
    const [a, b, c, d] = [scene.faces[0]!.folded[0]!, scene.faces[0]!.folded[1]!, scene.faces[0]!.folded[2]!, scene.faces[1]!.folded.find(([, , z]) => Math.abs(z) > 1)!].map((p) => new THREE.Vector3(...p));
    const up = a!.add(b!).sub(c!).sub(d!).normalize();
    view.setScene(scene, stood(scene.faces, new THREE.Quaternion().setFromUnitVectors(up, new THREE.Vector3(0, 0, 1))));
    settle();
    expect(height()).toBeGreaterThan(48);
    expect(height()).toBeLessThan(52);
  });

  it.each([["tetra", 2.5], ["cube", Math.PI / 2]] as const)("keeps the camera and the base of the %s still while it folds, and the solid fills the view", (name, angle) => {
    const view = open();
    dom.resize(600, 400);
    const scene = tilesScene(name);
    view.setScene(scene, stood(scene.faces, new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), angle)));
    const at = (fold: number): { camera: number[]; tiles: THREE.Matrix4[]; reach: number } => {
      view.setFold(fold);
      settle();
      const { camera, target } = OrbitControls.last!;
      camera.lookAt(target);
      camera.updateMatrixWorld();
      const tiles: THREE.Matrix4[] = [];
      let reach = 0;
      (gpu.lastScene as THREE.Scene).traverse((o) => {
        if (o.name !== "tile") return;
        tiles.push(o.matrixWorld.clone());
        const corners = (o as THREE.Mesh).geometry.getAttribute("position");
        for (let i = 0; i < corners.count; i++) {
          const p = new THREE.Vector3().fromBufferAttribute(corners, i).applyMatrix4(o.matrixWorld).project(camera);
          reach = Math.max(reach, Math.abs(p.x), Math.abs(p.y));
        }
      });
      return { camera: [...camera.position.toArray(), ...target.toArray()], tiles, reach };
    };
    const folds = Array.from({ length: 41 }, (_, i) => at(1 - i / 40));
    for (const { camera } of folds) expect(camera).toEqual(folds[0]!.camera);
    expect(folds[0]!.reach).toBeLessThan(0.98);
    expect(folds[0]!.reach).toBeGreaterThan(0.8);
    const drift = (k: number): number => Math.max(...folds.flatMap(({ tiles }) => tiles[k]!.elements.map((v, i) => Math.abs(v - folds[0]!.tiles[k]!.elements[i]!))));
    expect(folds[0]!.tiles.filter((_, k) => drift(k) < 1e-6)).toHaveLength(1);
  });

  it("eases between flat and folded with the button", () => {
    const view = open(false);
    dom.resize(600, 400);
    view.setScene(mixedUnrouted);
    view.setFold(0);
    settle();
    button(view.element, "Fold").click();
    dom.frame(16);
    dom.frame(32);
    expect(fold(view)).toBeGreaterThan(0);
    expect(fold(view)).toBeLessThan(0.5);
    settle(32);
    expect(fold(view)).toBe(1);
    button(view.element, "Unfold").click();
    settle();
    expect(fold(view)).toBe(0);
  });

  it("keeps the fold when the scene changes", () => {
    const view = open();
    dom.resize(600, 400);
    view.setScene(mixedUnrouted);
    view.setFold(0.4);
    view.setScene(mixedRouted);
    settle();
    expect(fold(view)).toBe(0.4);
    expect(count("cables")).toBeGreaterThan(0);
  });

  it("hides cables with their checkbox, also in the next scene", () => {
    const view = open();
    dom.resize(600, 400);
    view.setScene(mixedRouted);
    const box = withAttribute(view.element, "data-toggle", "cables")[0] as MockElement & { checked: boolean };
    box.checked = false;
    box.dispatch("change");
    settle();
    expect(count("cables")).toBe(0);
    view.setScene({ ...mixedRouted });
    settle();
    expect(count("cables")).toBe(0);
    expect(count("parts")).toBeGreaterThan(0);
  });

  it("leaves the camera where the user puts it, and frames the model again after a double click", () => {
    const view = open();
    dom.resize(600, 400);
    view.setScene(mixedUnrouted);
    settle();
    const controls = OrbitControls.last!;
    const framed = controls.camera.position.clone() as THREE.Vector3;
    controls.fire("start");
    const taken = controls.camera.position.addScalar(30).clone() as THREE.Vector3;
    view.setScene(mixedRouted);
    view.setFold(0);
    settle();
    expect(controls.camera.position.distanceTo(taken)).toBe(0);
    (controls.domElement as MockElement).dispatch("dblclick");
    expect(controls.camera.position.distanceTo(framed)).toBeLessThan(1e-6);
  });

  it("frames the folded solid and turns about its middle, also when it opens flat", () => {
    const view = open();
    dom.resize(600, 400);
    view.setFold(0);
    view.setScene(mixedUnrouted);
    const { camera, target } = OrbitControls.last!;
    camera.lookAt(target);
    camera.updateMatrixWorld();
    // the stage turns the model over
    const corners = mixedUnrouted.faces.flatMap((f) => f.folded.map(([x, y, z]) => new THREE.Vector3(x, -y, -z)));
    const solid = new THREE.Box3().setFromPoints(corners);
    expect(solid.containsPoint(target)).toBe(true);
    const reach = Math.max(...corners.map((p) => p.clone().project(camera)).flatMap((p) => [Math.abs(p.x), Math.abs(p.y)]));
    expect(reach).toBeLessThan(0.95);
    expect(reach).toBeGreaterThan(0.8);
  });

  it("says so when 3D cannot start", () => {
    gpu.fail = true;
    const view = open();
    dom.resize(600, 400);
    view.setScene(mixedUnrouted);
    settle();
    expect(descendants(view.element).some((n) => n.textContent.includes("3D view"))).toBe(true);
  });

  it("frees the GPU and stops on dispose", () => {
    const view = open();
    dom.resize(600, 400);
    view.setScene(mixedRouted);
    view.dispose();
    expect(gpu.disposed).toBe(1);
    const drawn = gpu.draws;
    settle();
    expect(gpu.draws).toBe(drawn);
  });

  it("is empty without a scene", () => {
    const view = open();
    dom.resize(600, 400);
    view.setScene(mixedRouted);
    view.setScene(null);
    settle();
    expect(count("tile")).toBe(0);
  });
});
