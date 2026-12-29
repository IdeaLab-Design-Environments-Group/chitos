import { readFileSync } from "node:fs";
import * as THREE from "three";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NetModel } from "../../src/viewer/net-model.js";
import { loadPartModels } from "../../src/viewer/part-models.js";
import type { NetScene } from "../../src/design/net-scene.js";
import { mixedRouted, mixedUnrouted } from "../fixtures/mixed-scene.js";
import { tailExits, tailScene } from "../fixtures/tail-scene.js";
import { routedScene, tilesScene } from "../fixtures/net-dom.js";

const named = (model: NetModel, name: string | RegExp): THREE.Object3D[] => {
  const out: THREE.Object3D[] = [];
  model.group.traverse((o) => { if (typeof name === "string" ? o.name === name : name.test(o.name)) out.push(o); });
  return out;
};
const meshes = (root: THREE.Object3D): THREE.Mesh[] => {
  const out: THREE.Mesh[] = [];
  root.traverse((o) => { if (o instanceof THREE.Mesh) out.push(o); });
  return out;
};
/** Every vertex under an object, in the frame of another */
function vertices(root: THREE.Object3D, frame: THREE.Object3D): THREE.Vector3[] {
  root.updateWorldMatrix(true, true);
  frame.updateWorldMatrix(true, false);
  const into = frame.matrixWorld.clone().invert();
  return meshes(root).flatMap((m) => {
    const p = m.geometry.getAttribute("position");
    return Array.from({ length: p.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld).applyMatrix4(into));
  });
}
const colorOf = (o: THREE.Object3D): string => `#${((o as THREE.Mesh).material as THREE.MeshStandardMaterial).color.getHexString()}`;

describe("NetModel", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("puts each tile on its folded corners at 1 and flat at 0", () => {
    const model = new NetModel(mixedUnrouted);
    for (const t of [0, 1]) {
      model.setFold(t);
      mixedUnrouted.faces.forEach((f, i) => f.flat.forEach((p, k) => {
        const at = new THREE.Vector3(p[0], p[1], 0).applyMatrix4(model.tile(i).matrix);
        const want = t === 1 ? f.folded[k]! : [p[0], p[1], 0];
        expect(at.distanceTo(new THREE.Vector3(want[0], want[1], want[2]))).toBeLessThan(1e-6);
      }));
    }
  });

  it("shows bare tiles solid and tiles with wiring see-through", () => {
    const opacity = (scene: NetScene): number => ((named(new NetModel(scene), "tile")[0] as THREE.Mesh).material as THREE.MeshStandardMaterial).opacity;
    expect(opacity({ ...tilesScene("cube"), components: [] })).toBe(1);
    expect(opacity(routedScene("cube"))).toBeLessThan(0.5);
  });

  it("keeps two tiles in a valley from cutting into each other", () => {
    const model = new NetModel(mixedUnrouted);
    model.setFold(1);
    const [below, above] = [named(model, "tile")[2]!, named(model, "tile")[3]!];
    const edge = Math.max(...vertices(below, model.tile(2)).map((v) => v.x));
    expect(Math.min(...vertices(above, model.tile(2)).map((v) => v.x))).toBeGreaterThan(edge - 1e-6);
  });

  it("has no cables or connectors before routing", () => {
    const model = new NetModel(mixedUnrouted);
    for (const name of ["cable", /male/]) expect(named(model, name)).toHaveLength(0);
    expect(named(model, "part")).toHaveLength(3);
  });

  it("lays each cable on its tile in its net's colour, with bare ends", () => {
    const model = new NetModel(mixedRouted);
    const cables = named(model, "cable");
    expect(cables.map((c) => colorOf(c.children[0]!))).toEqual(["#16a34a", "#9333ea"]);
    expect(cables.every((c) => c.parent === model.tile(0))).toBe(true);
    const heights = vertices(cables[0]!, model.tile(0)).map((v) => v.z);
    expect(Math.min(...heights)).toBeCloseTo(-1.57, 1);
    expect(Math.max(...heights)).toBeCloseTo(1.5 + 1.57, 1);
  });

  it("can leave the cables out", () => {
    expect(named(new NetModel(mixedRouted, { cables: false }), "cable")).toHaveLength(0);
  });

  it("mates every used connector face to face when folded", () => {
    const scene = routedScene("tetra");
    const model = new NetModel(scene);
    model.setFold(1);
    const used = scene.result!.pogoConnectors.filter((c) => c.used);
    expect(named(model, /male/)).toHaveLength(2 * used.length);
    for (const c of used) {
      const [male, female] = [named(model, `male-${c.id}`)[0]!, named(model, `female-${c.id}`)[0]!];
      const padTile = model.tile(c.female.face);
      expect(male.parent === model.tile(c.male.face)).toBe(true);
      expect(Math.max(...vertices(male, padTile).map((v) => v.z))).toBeCloseTo(-c.standoff, 1);
      expect(Math.min(...vertices(female, padTile).map((v) => v.z))).toBeCloseTo(-c.standoff, 1);
    }
  });

  it("keeps housings clear of the tile they hang from", () => {
    for (const name of ["tetra", "cube"] as const) {
      const scene = routedScene(name);
      const model = new NetModel(scene);
      model.setFold(1);
      for (const c of scene.result!.pogoConnectors.filter((c) => c.used)) {
        const top = (part: string, face: number): number =>
          Math.max(...named(model, `${part}-${c.id}`).flatMap((o) => vertices(o, model.tile(face)).map((v) => v.z)));
        expect(top("male", c.male.face)).toBeLessThan(-0.01);
        expect(top("female", c.female.face)).toBeLessThan(-0.01);
        expect(top("riser", c.male.face)).toBeLessThan(-0.01);
      }
    }
  });

  it("puts a riser only under a housing that leans away from its tile", () => {
    expect(named(new NetModel(routedScene("tetra")), /riser/)).not.toHaveLength(0);
    // square corners: the housing lies on the tile with its side
    expect(named(new NetModel(routedScene("cube")), /riser/)).toHaveLength(0);
  });

  it("runs each male solder tail from its hole to the back of the housing", () => {
    for (const degrees of [50, 70, 90, 110]) {
      const scene = tailScene((degrees * Math.PI) / 180, 3);
      const model = new NetModel(scene);
      const tails = named(model, /^tail-/).filter((t) => t.parent === model.tile(0));
      const exits = tailExits(scene).map((p) => new THREE.Vector3(...p));
      expect(tails).toHaveLength(3);
      tails.forEach((tail, i) => {
        const [x, y] = scene.result!.pogoPairs[i]!.pin.pos;
        const wire = vertices(tail, model.tile(0));
        const nearest = (p: THREE.Vector3): number => Math.min(...wire.map((v) => v.distanceTo(p)));
        expect(nearest(exits[i]!), `${degrees} degrees`).toBeLessThan(0.5);
        expect(nearest(new THREE.Vector3(x, y, exits[i]!.z))).toBeLessThan(0.5);
        expect(Math.max(...wire.map((v) => v.z))).toBeGreaterThan(1.5);
        expect(wire.every((v) => v.x < exits[i]!.x + 0.5 && v.x > x - 0.5)).toBe(true);
      });
    }
  });

  it("shows and hides a layer", () => {
    const model = new NetModel(routedScene("cube"));
    model.setLayers({ cables: false });
    expect(named(model, "cable").every((o) => !o.visible)).toBe(true);
    expect(named(model, "part").every((o) => o.visible)).toBe(true);
    model.setLayers({ cables: true, parts: false, connectors: false });
    expect(named(model, "cable").every((o) => o.visible)).toBe(true);
    expect([...named(model, "part"), ...named(model, /male/)].some((o) => o.visible)).toBe(false);
  });

  it("draws a plain body for an unknown part and the fab model once it is loaded", async () => {
    const lit = (scene: NetScene): number => meshes(named(new NetModel(scene), "body")[1]!).length;
    const scene = routedScene("tetra");
    expect(lit(scene)).toBe(1);
    vi.stubGlobal("fetch", async () => ({ ok: true, json: async () => JSON.parse(readFileSync("public/parts/LED_1206.json", "utf8")) }));
    await loadPartModels(["LED_1206"]);
    expect(lit(scene)).toBe(4);
  });

  it("gives the corners to frame at any fold", () => {
    const scene = routedScene("cube");
    const size = (t: number): THREE.Vector3 => new THREE.Box3().setFromPoints(new NetModel(scene).corners(t)).getSize(new THREE.Vector3());
    expect(size(1).toArray().map(Math.round)).toEqual([70, 70, 70]);
    expect(size(0).toArray().map(Math.round)).toEqual([210, 280, 0]);
  });

  it("frees every geometry and material", () => {
    const model = new NetModel(routedScene("tetra"));
    const owned = new Set<THREE.BufferGeometry | THREE.Material>();
    model.group.traverse((o) => {
      const { geometry, material } = o as THREE.Mesh;
      if (geometry) owned.add(geometry);
      if (material) owned.add(material as THREE.Material);
    });
    const freed = new Set<unknown>();
    for (const thing of owned) (thing as THREE.BufferGeometry).addEventListener("dispose", () => freed.add(thing));
    model.dispose();
    expect(freed.size).toBe(owned.size);
  });
});
