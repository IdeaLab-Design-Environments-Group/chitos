import { describe, expect, it } from "vitest";
import { importMesh } from "../../../src/mesh/mesh-import.js";
import { CUBE, bytesOf, cubeBuffer, cubeGltf, glbOf, volume } from "../../fixtures/mesh-files.js";

const loadGlb = (json: object, bin = cubeBuffer()) => importMesh("a.glb", glbOf(json, bin));
const round = (v: readonly number[]) => v.map((c) => Math.round(c * 1e6) / 1e6 + 0);

describe("GLB and glTF import", () => {
  it("reads an indexed mesh from a GLB", async () => {
    const mesh = await loadGlb(cubeGltf([{ mesh: 0 }]));
    expect(mesh.vertices).toEqual(CUBE.vertices);
    expect(mesh.faces).toHaveLength(12);
    expect(volume(mesh)).toBeCloseTo(24);
  });

  it("reads a glTF with its buffer embedded as base64", async () => {
    const uri = `data:application/octet-stream;base64,${Buffer.from(cubeBuffer()).toString("base64")}`;
    const mesh = await importMesh("a.gltf", bytesOf(JSON.stringify(cubeGltf([{ mesh: 0 }], { buffers: [{ byteLength: 168, uri }] }))));
    expect(volume(mesh)).toBeCloseTo(24);
  });

  it("applies nested node transforms: scale, then rotation, then translation", async () => {
    const half = Math.SQRT1_2;
    const mesh = await loadGlb(cubeGltf([
      { translation: [10, 0, 0], children: [1] },
      { mesh: 0, scale: [2, 1, 1], rotation: [0, 0, half, half], translation: [0, 0, 5] },
    ]));
    expect(round(mesh.vertices[1]!)).toEqual([10, 4, 5]);
    expect(volume(mesh)).toBeCloseTo(48);
  });

  it("applies a column-major matrix and keeps faces outward under a mirror", async () => {
    const mesh = await loadGlb(cubeGltf([{ mesh: 0, matrix: [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 7, 8, 9, 1] }]));
    expect(mesh.vertices[6]).toEqual([5, 11, 13]);
    expect(volume(mesh)).toBeCloseTo(24);
  });

  it("instances a mesh used by several nodes", async () => {
    const mesh = await loadGlb(cubeGltf([{ mesh: 0 }, { mesh: 0, translation: [9, 0, 0] }], { scenes: [{ nodes: [0, 1] }] }));
    expect(mesh.faces).toHaveLength(24);
  });

  it("reads strips, fans and unindexed triangles, and skips lines", async () => {
    const square = new Uint8Array(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0]).buffer);
    const primitives = [4, 5, 6, 1].map((mode) => ({ mode, attributes: { POSITION: mode === 4 ? 1 : 0 } }));
    const mesh = await loadGlb({
      asset: { version: "2.0" },
      nodes: [{ mesh: 0 }],
      meshes: [{ primitives }],
      accessors: [
        { bufferView: 0, componentType: 5126, count: 4, type: "VEC3" },
        { bufferView: 0, componentType: 5126, count: 3, type: "VEC3" },
      ],
      bufferViews: [{ buffer: 0, byteLength: 48 }],
      buffers: [{ byteLength: 48 }],
    }, square);
    expect(mesh.faces).toEqual([[0, 1, 2], [3, 4, 5], [5, 4, 6], [3, 4, 5], [3, 5, 6]]);
  });

  it("reads interleaved, quantised positions", async () => {
    const bin = new Uint8Array(new Int16Array([0, 0, 0, 99, 32767, 0, 0, 99, 0, 32767, 0, 99]).buffer);
    const mesh = await loadGlb({
      asset: { version: "2.0" },
      nodes: [{ mesh: 0 }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
      accessors: [{ bufferView: 0, componentType: 5122, normalized: true, count: 3, type: "VEC3" }],
      bufferViews: [{ buffer: 0, byteLength: 24, byteStride: 8 }],
      buffers: [{ byteLength: 24 }],
    }, bin);
    expect(mesh.vertices).toEqual([[0, 0, 0], [1, 0, 0], [0, 1, 0]]);
  });

  it("says what to do about external buffers and compression", async () => {
    const external = bytesOf(JSON.stringify(cubeGltf([{ mesh: 0 }], { buffers: [{ byteLength: 168, uri: "cube.bin" }] })));
    await expect(importMesh("a.gltf", external)).rejects.toThrow(/cube\.bin.*GLB/);
    await expect(loadGlb(cubeGltf([{ mesh: 0 }], { extensionsRequired: ["KHR_draco_mesh_compression"] }))).rejects.toThrow(/KHR_draco_mesh_compression/);
  });

  it("rejects a truncated GLB and glTF 1", async () => {
    const glb = glbOf(cubeGltf([{ mesh: 0 }]), cubeBuffer());
    await expect(importMesh("a.glb", glb.subarray(0, glb.length - 100))).rejects.toThrow(/truncated/);
    await expect(loadGlb({ ...cubeGltf([{ mesh: 0 }]), asset: { version: "1.0" } })).rejects.toThrow(/version 1\.0/);
  });
});
