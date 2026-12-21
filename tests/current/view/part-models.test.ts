import { readFileSync } from "node:fs";
import * as THREE from "three";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadPartModels, modelMatrix, partMatrix, partModel, type PartModel } from "../../../src/view/part-models.js";

const base: PartModel = { source: "x.step", offset: [0, 0, 0], scale: [1, 1, 1], rotate: [0, 0, 0], meshes: [] };
const apply = (m: THREE.Matrix4, p: [number, number, number]): number[] => new THREE.Vector3(...p).applyMatrix4(m).toArray();
const close = (a: number[], b: number[]): void => a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, 9));

describe("modelMatrix", () => {
  it("is the identity without a transform", () => close(apply(modelMatrix(base), [1, 2, 3]), [1, 2, 3]));
  it("turns clockwise about z, as KiCad does", () => close(apply(modelMatrix({ ...base, rotate: [0, 0, 90] }), [0, 1, 0]), [1, 0, 0]));
  it("scales, then rotates, then offsets", () => {
    close(apply(modelMatrix({ ...base, scale: [2, 2, 2], rotate: [0, 0, 90], offset: [1, 0, 0.5] }), [1, 0, 0]), [1, -2, 0.5]);
  });
});

describe("partMatrix", () => {
  it("lays footprint x along the part's axis and stands it on the tile", () => {
    const m = partMatrix([60, 15], [0, 1], 1.5);
    close(apply(m, [1, 0, 0]), [60, 16, 1.5]);
    close(apply(m, [0, 1, 0]), [59, 15, 1.5]);
    close(apply(m, [0, 0, 2]), [60, 15, 3.5]);
  });
});

describe("the LED model", () => {
  it("lies along footprint x, above the tile", () => {
    const model = JSON.parse(readFileSync("public/models/LED_1206.json", "utf8")) as PartModel;
    const m = modelMatrix(model);
    const box = new THREE.Box3();
    for (const { position } of model.meshes) for (let i = 0; i < position.length; i += 3) {
      box.expandByPoint(new THREE.Vector3(...position.slice(i, i + 3)).applyMatrix4(m));
    }
    expect(box.max.x - box.min.x).toBeCloseTo(3.2, 2);
    expect(box.max.y - box.min.y).toBeCloseTo(1.5, 2);
    expect(box.min.z).toBeGreaterThanOrEqual(0);
  });
});

describe("loadPartModels", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("fetches each footprint once and says when a model arrived", async () => {
    const fetch = vi.fn(async (url: string) => (url.includes("Known") ? { ok: true, json: async () => base } : { ok: false }));
    vi.stubGlobal("fetch", fetch);
    expect(await loadPartModels(["Known", "Known", "Missing"])).toBe(true);
    expect(partModel("Known")).toEqual(base);
    expect(partModel("Missing")).toBeNull();
    expect(await loadPartModels(["Known", "Missing"])).toBe(false);
    expect(fetch.mock.calls.map((c) => c[0])).toEqual(["models/Known.json", "models/Missing.json"]);
  });

  it("does without a model when the page answers with something else", async () => {
    vi.stubGlobal("fetch", async () => ({ ok: true, json: async () => JSON.parse("<!doctype html>") }));
    expect(await loadPartModels(["Fallback"])).toBe(false);
    expect(partModel("Fallback")).toBeNull();
  });

  it("lets two callers wait for the same model", async () => {
    vi.stubGlobal("fetch", async () => ({ ok: true, json: async () => base }));
    expect(await Promise.all([loadPartModels(["Shared"]), loadPartModels(["Shared"])])).toEqual([true, true]);
  });
});
