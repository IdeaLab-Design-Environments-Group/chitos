import { readFileSync } from "node:fs";
import * as THREE from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NetFoldedView } from "../../../src/view/net-folded-view.js";
import { applyPose, foldPoses } from "../../../src/model/fold-pose.js";
import { importMesh } from "../../../src/pipeline/mesh-import.js";
import { mixedRouted, mixedUnrouted } from "../fixtures/mixed-scene.js";
import type { MockElement } from "./mock-dom.js";
import { button, descendants, installNetDom, type NetDom, tilesScene, uninstallNetDom, withAttribute } from "./net-dom.js";
import { gpu, OrbitControls, resetGpu } from "./three-stub.js";

vi.mock("three", async (original) => (await import("./three-stub.js")).threeStub(original as () => Promise<any>));
vi.mock("three/examples/jsm/controls/OrbitControls.js", async () => ({ OrbitControls: (await import("./three-stub.js")).OrbitControls }));

const slider = (view: NetFoldedView): MockElement => descendants(view.element).find((n) => n.type === "range")!;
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
    const heard: number[] = [];
    view.onFold((t) => heard.push(t));
    dom.resize(600, 400);
    view.setScene(mixedUnrouted);
    settle();
    expect(slider(view).value).toBe("100");
    expect(height()).toBeGreaterThan(20);
    slider(view).value = "0";
    slider(view).dispatch("input");
    settle();
    expect(height()).toBeCloseTo(1.5, 6);
    expect(heard.at(-1)).toBe(0);
    expect(view.fold).toBe(0);
  });

  it("shows the solid the way its file has it", async () => {
    const mesh = await importMesh("t.stl", new Uint8Array(readFileSync(new URL("../../../public/examples/sample-tetrahedron.stl", import.meta.url))));
    const view = open();
    dom.resize(600, 400);
    view.setScene(tilesScene("tetra"));
    settle();
    const onItsFace = height();
    view.setScene(tilesScene("tetra"), mesh);
    settle();
    // the file has it on an edge, so it is lower: edge / sqrt(2) and not edge * sqrt(2/3)
    expect(onItsFace).toBeGreaterThan(56);
    expect(height()).toBeGreaterThan(48);
    expect(height()).toBeLessThan(52);
  });

  it.each([["tetra", "sample-tetrahedron.stl"], ["cube", "sample-cube.stl"]] as const)("keeps the camera and the base of the %s still while it folds, with everything in view", async (name, file) => {
    const mesh = await importMesh(file, new Uint8Array(readFileSync(new URL(`../../../public/examples/${file}`, import.meta.url))));
    const view = open();
    dom.resize(600, 400);
    view.setScene(tilesScene(name), mesh);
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
    for (const { camera, reach } of folds) {
      expect(camera).toEqual(folds[0]!.camera);
      expect(reach).toBeLessThan(1);
    }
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
    expect(view.fold).toBeGreaterThan(0);
    expect(view.fold).toBeLessThan(0.5);
    settle(32);
    expect(view.fold).toBe(1);
    button(view.element, "Unfold").click();
    settle();
    expect(view.fold).toBe(0);
  });

  it("keeps the fold when the scene changes", () => {
    const view = open();
    dom.resize(600, 400);
    view.setScene(mixedUnrouted);
    view.setFold(0.4);
    view.setScene(mixedRouted);
    settle();
    expect(view.fold).toBe(0.4);
    expect(count("cable")).toBe(2);
  });

  it("hides cables with their checkbox, also in the next scene", () => {
    const view = open();
    dom.resize(600, 400);
    view.setScene(mixedRouted);
    const box = withAttribute(view.element, "data-toggle", "cables")[0] as MockElement & { checked: boolean };
    box.checked = false;
    box.dispatch("change");
    settle();
    expect(count("cable")).toBe(0);
    view.setScene({ ...mixedRouted });
    settle();
    expect(count("cable")).toBe(0);
    expect(count("part")).toBe(3);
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

  it("frames the whole way from flat to folded, filling the picture", () => {
    const view = open();
    dom.resize(600, 400);
    view.setScene(mixedUnrouted);
    const { camera, target } = OrbitControls.last!;
    camera.lookAt(target);
    camera.updateMatrixWorld();
    const reach = Math.max(...Array.from({ length: 41 }, (_, k) => foldPoses(mixedUnrouted.faces, k / 40)).flatMap((poses) =>
      mixedUnrouted.faces.flatMap((f, i) => f.flat.flatMap((p) => {
        const [x, y, z] = applyPose(poses[i]!, p);
        // the stage turns the model over
        const seen = new THREE.Vector3(x, -y, -z).project(camera);
        return [Math.abs(seen.x), Math.abs(seen.y)];
      }))));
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
