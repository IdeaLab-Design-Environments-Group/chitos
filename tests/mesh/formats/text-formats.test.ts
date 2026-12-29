import { describe, expect, it } from "vitest";
import { importMesh } from "../../../src/mesh/mesh-import.js";
import { AppError } from "../../../src/base/errors.js";
import { CUBE, bytesOf, asciiStl, binaryStl } from "../../fixtures/mesh-files.js";

const load = (name: string, text: string) => importMesh(name, bytesOf(text));

describe("STL import", () => {
  it("reads ASCII triangles as soup", async () => {
    const mesh = await load("cube.stl", asciiStl(CUBE));
    expect(mesh.faces).toHaveLength(12);
    expect(mesh.vertices).toHaveLength(36);
    expect(mesh.vertices[2]).toEqual([2, 3, 0]);
  });

  it("reads exponents and several solids in one file", async () => {
    const facet = "facet normal 0 0 1\nouter loop\nvertex 1e1 -2.5E-1 +3\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\n";
    const mesh = await load("two.STL", `solid a\n${facet}endsolid a\nsolid b\n${facet}endsolid b\n`);
    expect(mesh.faces).toEqual([[0, 1, 2], [3, 4, 5]]);
    expect(mesh.vertices[0]).toEqual([10, -0.25, 3]);
  });

  it("reads binary, also when the header starts with solid", async () => {
    const mesh = await importMesh("cube.stl", binaryStl(CUBE, "solid made by a CAD tool"));
    expect(mesh.faces).toHaveLength(12);
    expect(mesh.vertices[2]).toEqual([2, 3, 0]);
  });

  it("reads bytes that start inside a larger buffer", async () => {
    const file = binaryStl(CUBE);
    const padded = new Uint8Array(file.length + 7);
    padded.set(file, 7);
    expect((await importMesh("cube.stl", padded.subarray(7))).faces).toHaveLength(12);
  });

  it("rejects a truncated binary file", async () => {
    await expect(importMesh("cube.stl", binaryStl(CUBE).subarray(0, 400))).rejects.toThrow(/truncated.*12 triangles/);
  });

  it("rejects a facet with a missing vertex", async () => {
    await expect(load("bad.stl", "solid\nfacet\nvertex 0 0 0\nvertex 1 0 0\nendfacet\nendsolid")).rejects.toThrow(/2 vertices/);
  });
});

describe("OBJ import", () => {
  it("keeps polygon faces and ignores normals, UVs and groups", async () => {
    const mesh = await load("quad.obj", [
      "mtllib a.mtl", "o quad", "v 0 0 0", "v 1 0 0 0.5 0.5 0.5", "v\t1 1 0", "v 0 1 0", "vt 0 0", "vn 0 0 1",
      "g side", "usemtl red", "f 1/1/1 2//1 3/1 4 # comment", "l 1 2", "",
    ].join("\r\n"));
    expect(mesh.vertices).toEqual([[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]]);
    expect(mesh.faces).toEqual([[0, 1, 2, 3]]);
  });

  it("resolves negative indices and joins continued lines", async () => {
    const mesh = await load("neg.obj", "v 0 0 0\nv 1 0 0\nv 0 1 0\nf -3 -2 \\\n-1\n");
    expect(mesh.faces).toEqual([[0, 1, 2]]);
  });

  it("names the line of a bad vertex or index", async () => {
    await expect(load("bad.obj", "v 0 0 zero\nf 1 1 1")).rejects.toThrow(/line 1/);
    await expect(load("bad.obj", "v 0 0 0\nf 1 2 9")).rejects.toThrow(/line 2/);
    await expect(load("bad.obj", "v 0 0 0\nv 1 0 0\nf 1 2")).rejects.toThrow(/line 3/);
    await expect(load("bad.obj", "v 0 0 0\nf 0 1 1")).rejects.toThrow(/line 2/);
  });
});

describe("OFF import", () => {
  const square = "0 0 0\n1 0 0\n1 1 0\n0 1 0\n";

  it("reads polygons, comments and face colours", async () => {
    const mesh = await load("a.off", `OFF\n# a comment\n4 1 0\n\n${square}4 0 1 2 3 255 0 0 # red\n`);
    expect(mesh.vertices).toHaveLength(4);
    expect(mesh.faces).toEqual([[0, 1, 2, 3]]);
  });

  it("reads counts on the header line, a missing header and coloured vertices", async () => {
    expect((await load("a.off", `OFF 4 1 0\n${square}4 0 1 2 3`)).faces).toHaveLength(1);
    expect((await load("a.off", `OFF4 1 0\n${square}4 0 1 2 3`)).faces).toHaveLength(1);
    expect((await load("a.off", `4 1 0\n${square}4 0 1 2 3`)).faces).toHaveLength(1);
    const coloured = await load("a.off", "COFF\n3 1 0\n0 0 0 255 0 0 255\n1 0 0 0 255 0 255\n0 1 0 0 0 255 255\n3 0 1 2");
    expect(coloured.vertices[1]).toEqual([1, 0, 0]);
  });

  it("rejects missing rows, short faces and binary OFF", async () => {
    await expect(load("a.off", "# c\nOFF\n3 1 0\n0 0 0\n1 0 0\n0 1 0\n4 0 1 2")).rejects.toThrow(/face 1 lists 3 of its 4/);
    await expect(load("a.off", `OFF\n4 2 0\n${square}4 0 1 2 3`)).rejects.toThrow(/ends early/);
    await expect(load("a.off", "OFF BINARY\n")).rejects.toThrow(/binary OFF/);
  });
});

describe("importMesh errors", () => {
  it("lists the supported formats for an unknown or broken file", async () => {
    for (const [name, text] of [["part.step", "ISO-10303"], ["noext", "x"], ["a.obj", "# nothing"], ["a.ply", "garbage"], ["a.3mf", "no zip"], ["a.glb", "no"], ["a.gltf", "{"]]) {
      const error = await load(name!, text!).then(() => null, (e: unknown) => e);
      expect(error, name).toBeInstanceOf(AppError);
      expect((error as AppError).domain).toBe("parse");
      expect((error as AppError).message).toContain(name);
      expect((error as AppError).message).toContain("STL, OBJ, PLY, OFF, 3MF, GLB, GLTF");
    }
  });

  it("rejects faces that point at missing vertices", async () => {
    await expect(load("a.off", "OFF\n3 1 0\n0 0 0\n1 0 0\n0 1 0\n3 0 1 7")).rejects.toThrow(/face 1 .*vertex 7.*3 vertices/);
  });

  it("rejects an empty file", async () => {
    await expect(load("a.stl", "")).rejects.toThrow(/empty/);
  });
});
