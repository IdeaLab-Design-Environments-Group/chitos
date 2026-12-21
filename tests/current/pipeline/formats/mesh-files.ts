/** Builds mesh files in memory for the import tests. */
import { deflateRawSync } from "node:zlib";
import type { PolyMesh } from "../../../../src/model/design.js";
import type { Vec3 } from "../../../../src/model/route-result.js";

/** 2 x 3 x 4 box, quads seen anticlockwise from outside */
export const CUBE: PolyMesh = {
  vertices: [[0, 0, 0], [2, 0, 0], [2, 3, 0], [0, 3, 0], [0, 0, 4], [2, 0, 4], [2, 3, 4], [0, 3, 4]],
  faces: [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]],
};

export const bytesOf = (text: string): Uint8Array => new TextEncoder().encode(text);

export function triangles(mesh: PolyMesh): [number, number, number][] {
  return mesh.faces.flatMap((f) => f.slice(2).map((c, k): [number, number, number] => [f[0]!, f[k + 1]!, c]));
}

/** Signed volume, positive when faces are anticlockwise seen from outside */
export function volume(mesh: PolyMesh): number {
  return triangles(mesh).reduce((sum, t) => {
    const [a, b, c] = t.map((i) => mesh.vertices[i]!) as unknown as [Vec3, Vec3, Vec3];
    return sum + (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }, 0);
}

export function asciiStl(mesh: PolyMesh): string {
  const facets = triangles(mesh).map((t) =>
    `facet normal 0 0 0\n outer loop\n${t.map((i) => `  vertex ${mesh.vertices[i]!.join(" ")}\n`).join("")} endloop\nendfacet\n`);
  return `solid cube\n${facets.join("")}endsolid cube\n`;
}

export function binaryStl(mesh: PolyMesh, header = ""): Uint8Array {
  const tris = triangles(mesh);
  const out = new Uint8Array(84 + 50 * tris.length);
  out.set(bytesOf(header).subarray(0, 80));
  const view = new DataView(out.buffer);
  view.setUint32(80, tris.length, true);
  tris.forEach((t, k) => t.forEach((i, c) => mesh.vertices[i]!.forEach((v, axis) =>
    view.setFloat32(84 + 50 * k + 12 + 12 * c + 4 * axis, v, true))));
  return out;
}

/** A zip of deflated entries. `zip64` writes sizes and offsets the way lib3mf does. */
export function zipOf(entries: Record<string, string>, { store = false, zip64 = false } = {}): Uint8Array {
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let at = 0;
  for (const [name, text] of Object.entries(entries)) {
    const raw = Buffer.from(text);
    const data = store ? raw : deflateRawSync(raw);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(store ? 0 : 8, 8);
    head.writeUInt16LE(name.length, 26);
    const extra = Buffer.alloc(zip64 ? 28 : 0);
    if (zip64) {
      extra.writeUInt16LE(1, 0);
      extra.writeUInt16LE(24, 2);
      extra.writeBigUInt64LE(BigInt(raw.length), 4);
      extra.writeBigUInt64LE(BigInt(data.length), 12);
      extra.writeBigUInt64LE(BigInt(at), 20);
    }
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(store ? 0 : 8, 10);
    entry.writeUInt32LE(zip64 ? 0xffffffff : data.length, 20);
    entry.writeUInt32LE(zip64 ? 0xffffffff : raw.length, 24);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt16LE(extra.length, 30);
    entry.writeUInt32LE(zip64 ? 0xffffffff : at, 42);
    local.push(head, Buffer.from(name), data);
    central.push(entry, Buffer.from(name), extra);
    at += head.length + name.length + data.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(entries).length, 8);
  end.writeUInt16LE(Object.keys(entries).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(zip64 ? 0xffffffff : at, 16);
  const end64 = Buffer.alloc(zip64 ? 76 : 0);
  if (zip64) {
    end64.writeUInt32LE(0x06064b50, 0);
    end64.writeBigUInt64LE(BigInt(at), 48);
    end64.writeUInt32LE(0x07064b50, 56);
    end64.writeBigUInt64LE(BigInt(at + directory.length), 64);
  }
  return new Uint8Array(Buffer.concat([...local, directory, end64, end]));
}

export function objectXml(id: number, mesh: PolyMesh, attrs = ""): string {
  const vertices = mesh.vertices.map(([x, y, z]) => `<vertex x="${x}" y="${y}" z="${z}"/>`).join("\n");
  const faces = triangles(mesh).map(([a, b, c]) => `<triangle v1="${a}" v2="${b}" v3="${c}" pid="1"/>`).join("\n");
  return `<object id="${id}" ${attrs}><mesh><vertices>${vertices}</vertices><triangles>${faces}</triangles></mesh></object>`;
}

export const modelXml = (resources: string, build: string, unit = "millimeter"): string =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<!-- <object id="9"/> -->\n<model unit="${unit}" xml:lang='en-US' ` +
  `xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><metadata name="Title">a &gt; b</metadata>` +
  `<resources>${resources}</resources><build>${build}</build></model>`;

/** The cube as glTF buffers: 8 float positions, then 36 uint16 indices */
export function cubeBuffer(): Uint8Array {
  const indices = triangles(CUBE).flat();
  const out = new Uint8Array(96 + 2 * indices.length);
  const view = new DataView(out.buffer);
  CUBE.vertices.flat().forEach((v, i) => view.setFloat32(4 * i, v, true));
  indices.forEach((v, i) => view.setUint16(96 + 2 * i, v, true));
  return out;
}

export const cubeGltf = (nodes: object[], extra: object = {}): Record<string, unknown> => ({
  asset: { version: "2.0" },
  scene: 0,
  scenes: [{ nodes: [0] }],
  nodes,
  meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
  accessors: [
    { bufferView: 0, componentType: 5126, count: 8, type: "VEC3" },
    { bufferView: 1, componentType: 5123, count: 36, type: "SCALAR" },
  ],
  bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 96 }, { buffer: 0, byteOffset: 96, byteLength: 72 }],
  buffers: [{ byteLength: 168 }],
  ...extra,
});

export function glbOf(json: object, bin: Uint8Array): Uint8Array {
  const text = Buffer.from(JSON.stringify(json));
  const jsonChunk = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, " ")]);
  const binChunk = Buffer.concat([bin, Buffer.alloc((4 - (bin.length % 4)) % 4)]);
  const chunk = (type: number, data: Buffer): Buffer => {
    const head = Buffer.alloc(8);
    head.writeUInt32LE(data.length, 0);
    head.writeUInt32LE(type, 4);
    return Buffer.concat([head, data]);
  };
  const body = Buffer.concat([chunk(0x4e4f534a, jsonChunk), chunk(0x004e4942, binChunk)]);
  const head = Buffer.alloc(12);
  head.writeUInt32LE(0x46546c67, 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(12 + body.length, 8);
  return new Uint8Array(Buffer.concat([head, body]));
}
