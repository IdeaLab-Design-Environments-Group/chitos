import { describe, expect, it } from "vitest";
import { importMesh } from "../../../src/mesh/mesh-import.js";
import { CUBE, bytesOf, volume } from "../../fixtures/mesh-files.js";

const header = (format: string) => [
  "ply", `format ${format} 1.0`, "comment made by hand", "obj_info x",
  "element camera 1", "property double fov",
  "element vertex 8", "property float x", "property float y", "property float z", "property uchar red",
  "element face 6", "property uchar flags", "property list uchar int vertex_indices",
  "end_header", "",
].join("\n");

function binaryPly(little: boolean): Uint8Array {
  const head = bytesOf(header(little ? "binary_little_endian" : "binary_big_endian"));
  const view = new DataView(new ArrayBuffer(8 + 8 * 13 + 6 * 18));
  let at = 0;
  view.setFloat64(at, 42, little);
  at += 8;
  for (const v of CUBE.vertices) {
    v.forEach((c, i) => view.setFloat32(at + 4 * i, c, little));
    view.setUint8(at + 12, 200);
    at += 13;
  }
  for (const f of CUBE.faces) {
    view.setUint8(at, 1);
    view.setUint8(at + 1, 4);
    f.forEach((v, i) => view.setInt32(at + 2 + 4 * i, v, little));
    at += 18;
  }
  const out = new Uint8Array(head.length + view.byteLength);
  out.set(head);
  out.set(new Uint8Array(view.buffer), head.length);
  return out;
}

describe("PLY import", () => {
  it("reads ASCII polygons and skips other elements and properties", async () => {
    const body = ["42", ...CUBE.vertices.map((v) => `${v.join(" ")} 200`), ...CUBE.faces.map((f) => `1 4 ${f.join(" ")}`)];
    const mesh = await importMesh("a.ply", bytesOf(header("ascii") + body.join("\n")));
    expect(mesh).toEqual(CUBE);
  });

  it.each([["little", true], ["big", false]])("reads binary %s endian", async (_, little) => {
    expect(await importMesh("a.ply", binaryPly(little))).toEqual(CUBE);
  });

  it("reads Windows line ends and the vertex_index name", async () => {
    const text = `${header("ascii").replace("vertex_indices", "vertex_index")}42\n`.replaceAll("\n", "\r\n");
    const body = [...CUBE.vertices.map((v) => `${v.join(" ")} 0`), ...CUBE.faces.map((f) => `1 4 ${f.join(" ")}`)].join("\r\n");
    expect(volume(await importMesh("a.ply", bytesOf(text + body)))).toBeCloseTo(24);
  });

  it("rejects a truncated file, a point cloud and a missing header", async () => {
    await expect(importMesh("a.ply", binaryPly(true).subarray(0, 380))).rejects.toThrow(/ends early/);
    await expect(importMesh("a.ply", bytesOf(`${header("ascii")}42\n0 0 0`))).rejects.toThrow(/ends early/);
    const cloud = "ply\nformat ascii 1.0\nelement vertex 1\nproperty float x\nproperty float y\nproperty float z\nend_header\n0 0 0\n";
    await expect(importMesh("a.ply", bytesOf(cloud))).rejects.toThrow(/no faces/);
    await expect(importMesh("a.ply", bytesOf("plywood"))).rejects.toThrow(/PLY header/);
  });
});
