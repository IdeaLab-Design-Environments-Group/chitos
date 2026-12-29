import { readFileSync } from "node:fs";
import * as THREE from "three";
import { afterEach, describe, expect, it, vi } from "vitest";
import { makeMaterials, NetModel } from "../../src/viewer/net-model.js";
import { FEMALE_COLOR, GOLD_COLOR, HOUSING_COLOR } from "../../src/viewer/net-shapes.js";
import { loadPartModels } from "../../src/viewer/part-models.js";
import type { NetScene } from "../../src/design/net-scene.js";
import type { PogoConnector } from "../../src/schema/route-result.js";
import { mixedRouted, mixedUnrouted } from "../fixtures/mixed-scene.js";
import { tailExits, tailScene } from "../fixtures/tail-scene.js";
import { routedScene, tilesScene } from "../fixtures/net-dom.js";

const materials = makeMaterials();
const build = (scene: NetScene, ...rest: [base?: number, cables?: boolean]): NetModel => new NetModel(scene, materials, ...rest);

const all = (root: THREE.Object3D, match: (mesh: THREE.Mesh) => boolean): THREE.Mesh[] => {
  const out: THREE.Mesh[] = [];
  root.traverse((o) => { if (o instanceof THREE.Mesh && match(o)) out.push(o); });
  return out;
};
const named = (model: NetModel, name: string): THREE.Mesh[] => all(model.group, (o) => o.name === name);
const isRiser = (o: THREE.Mesh): boolean => o.material === materials.riser;

/** Every vertex of some colour (all without one) under an object, in the frame of another */
function vertices(root: THREE.Object3D, frame: THREE.Object3D, color?: string): THREE.Vector3[] {
  root.updateWorldMatrix(true, true);
  frame.updateWorldMatrix(true, false);
  const into = frame.matrixWorld.clone().invert();
  const wanted = color && [...new Float32Array(new THREE.Color(color).toArray())].join();
  return all(root, () => true).flatMap((m) => {
    const [position, colors] = [m.geometry.getAttribute("position"), m.geometry.getAttribute("color")];
    return Array.from({ length: position.count }, (_, i) => i)
      .filter((i) => !wanted || (colors && [colors.getX(i), colors.getY(i), colors.getZ(i)].join() === wanted))
      .map((i) => new THREE.Vector3().fromBufferAttribute(position, i).applyMatrix4(m.matrixWorld).applyMatrix4(into));
  });
}
const heights = (points: readonly THREE.Vector3[]): number[] => points.map((v) => v.z);

/** The scene once per connector in use, with only that one */
const perConnector = (scene: NetScene): { c: PogoConnector; model: NetModel }[] =>
  scene.result!.pogoConnectors.filter((c) => c.used).map((c) => ({ c, model: build({ ...scene, result: { ...scene.result!, pogoConnectors: [c] } }) }));

describe("NetModel", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("puts each tile on its folded corners at 1 and flat at 0", () => {
    const model = build(mixedUnrouted);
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
    const opacity = (scene: NetScene): number => (named(build(scene), "tile")[0]!.material as THREE.MeshStandardMaterial).opacity;
    expect(opacity({ ...tilesScene("cube"), components: [] })).toBe(1);
    expect(opacity(routedScene("cube"))).toBeLessThan(0.5);
  });

  it("keeps two tiles in a valley from cutting into each other", () => {
    const model = build(mixedUnrouted);
    model.setFold(1);
    const [below, above] = [named(model, "tile")[2]!, named(model, "tile")[3]!];
    const edge = Math.max(...vertices(below, model.tile(2)).map((v) => v.x));
    expect(Math.min(...vertices(above, model.tile(2)).map((v) => v.x))).toBeGreaterThan(edge - 1e-6);
  });

  it("has no cables or connectors before routing", () => {
    const model = build(mixedUnrouted);
    for (const name of ["cables", "connectors"]) expect(named(model, name)).toHaveLength(0);
    expect(named(model, "parts")).not.toHaveLength(0);
  });

  it("draws each tile's solid pieces with one mesh per layer and paint", () => {
    const model = build(routedScene("cube"));
    for (const tile of model.group.children) {
      const drawn = all(tile, (o) => o.name !== "tile" && !isRiser(o)).map((o) => `${o.name} ${(o.material as THREE.Material).uuid}`);
      expect(new Set(drawn).size).toBe(drawn.length);
    }
  });

  it("lays each cable on its tile in its net's colour, with bare ends", () => {
    const model = build(mixedRouted);
    // the second goes under the first where they cross
    for (const [color, lowest] of [["#16a34a", -1.57], ["#9333ea", -2 * 1.57]] as const) {
      const cable = heights(vertices(model.tile(0), model.tile(0), color));
      expect(cable.length).toBeGreaterThan(0);
      expect(vertices(model.group, model.tile(0), color)).toHaveLength(cable.length);
      expect(Math.min(...cable)).toBeCloseTo(lowest, 1);
      expect(Math.max(...cable)).toBeCloseTo(1.5 + 1.57, 1);
    }
  });

  it("can leave the cables out", () => {
    expect(named(build(mixedRouted, 0, false), "cables")).toHaveLength(0);
  });

  it("mates every used connector face to face when folded", () => {
    const models = perConnector(routedScene("tetra"));
    expect(models).toHaveLength(3);
    for (const { c, model } of models) {
      const padTile = model.tile(c.female.face);
      expect(Math.max(...heights(vertices(model.tile(c.male.face), padTile, HOUSING_COLOR)))).toBeCloseTo(-c.standoff, 1);
      expect(Math.min(...heights(vertices(padTile, padTile, FEMALE_COLOR)))).toBeCloseTo(-c.standoff, 1);
    }
  });

  it("keeps housings clear of the tile they hang from", () => {
    for (const name of ["tetra", "cube"] as const) for (const { c, model } of perConnector(routedScene(name))) {
      for (const [face, color] of [[c.male.face, HOUSING_COLOR], [c.female.face, FEMALE_COLOR]] as const) {
        const tile = model.tile(face);
        expect(Math.max(...heights(vertices(tile, tile, color)))).toBeLessThan(-0.01);
        for (const riser of all(tile, isRiser)) expect(Math.max(...heights(vertices(riser, tile)))).toBeLessThan(-0.01);
      }
    }
  });

  it("puts a riser only under a housing that leans away from its tile", () => {
    const risersOnMale = (name: "tetra" | "cube"): THREE.Mesh[] =>
      perConnector(routedScene(name)).flatMap(({ c, model }) => all(model.tile(c.male.face), isRiser));
    expect(risersOnMale("tetra")).not.toHaveLength(0);
    // square corners: the housing lies on the tile with its side
    expect(risersOnMale("cube")).toHaveLength(0);
  });

  it("runs each male solder tail from its hole to the back of the housing", () => {
    for (const degrees of [50, 70, 90, 110]) {
      const scene = tailScene((degrees * Math.PI) / 180, 3);
      const model = build(scene);
      const exits = tailExits(scene).map((p) => new THREE.Vector3(...p));
      const gold = vertices(model.tile(0), model.tile(0), GOLD_COLOR);
      expect(exits).toHaveLength(3);
      exits.forEach((exit, i) => {
        const [x, y] = scene.result!.pogoPairs[i]!.pin.pos;
        // the contacts in the mating face are gold too, but further back than the exits
        const wire = gold.filter((v) => Math.abs(v.y - y) < 0.5 && v.x < exit.x + 0.5 && v.z > exit.z - 0.5);
        const nearest = (p: THREE.Vector3): number => Math.min(...wire.map((v) => v.distanceTo(p)));
        expect(nearest(exit), `${degrees} degrees`).toBeLessThan(0.5);
        expect(nearest(new THREE.Vector3(x, y, exit.z))).toBeLessThan(0.5);
        expect(Math.max(...wire.map((v) => v.z))).toBeGreaterThan(1.5);
        expect(wire.every((v) => v.x > x - 0.5)).toBe(true);
      });
    }
  });

  it("shows and hides a layer", () => {
    const model = build(routedScene("cube"));
    const visible = (): string[] => ["cables", "parts", "connectors"].filter((name) => {
      const meshes = named(model, name);
      expect(new Set(meshes.map((o) => o.visible)).size).toBe(1);
      return meshes[0]!.visible;
    });
    model.setLayers({ cables: false, parts: true, connectors: true });
    expect(visible()).toEqual(["parts", "connectors"]);
    model.setLayers({ cables: true, parts: false, connectors: false });
    expect(visible()).toEqual(["cables"]);
  });

  it("draws a plain body for an unknown part and the fab model once it is loaded", async () => {
    const bodies = (): string[] => (["body", "fab"] as const).filter((paint) => all(build(routedScene("tetra")).group, (o) => o.material === materials.paints[paint]).length > 0);
    expect(bodies()).toEqual(["body"]);
    vi.stubGlobal("fetch", async () => ({ ok: true, json: async () => JSON.parse(readFileSync("public/parts/LED_1206.json", "utf8")) }));
    await loadPartModels(["LED_1206"]);
    expect(bodies()).toContain("fab");
  });

  it("frees every geometry and leaves the materials to the view", () => {
    const model = build(routedScene("tetra"));
    const owned = new Set<THREE.BufferGeometry>();
    model.group.traverse((o) => {
      const { geometry } = o as THREE.Mesh;
      if (geometry) owned.add(geometry);
    });
    const freed = new Set<unknown>();
    for (const geometry of owned) geometry.addEventListener("dispose", () => freed.add(geometry));
    for (const material of Object.values(materials.paints)) material.addEventListener("dispose", () => freed.add(material));
    model.dispose();
    expect(owned.size).toBeGreaterThan(0);
    expect([...freed]).toEqual([...owned]);
  });
});
