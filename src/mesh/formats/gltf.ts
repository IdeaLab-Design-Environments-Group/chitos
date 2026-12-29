import type { PolyMesh } from "../../schema/design.js";
import type { Vec3 } from "../../schema/route-result.js";
import { type Affine, compose, IDENTITY, MeshBuilder } from "./affine.js";

interface GltfNode {
  mesh?: number;
  children?: number[];
  matrix?: number[];
  translation?: Vec3;
  rotation?: [number, number, number, number];
  scale?: Vec3;
}

interface Accessor {
  bufferView?: number;
  byteOffset?: number;
  componentType: number;
  normalized?: boolean;
  count: number;
  type: string;
  sparse?: object;
}

interface Gltf {
  asset?: { version?: string };
  extensionsRequired?: string[];
  scene?: number;
  scenes?: { nodes?: number[] }[];
  nodes?: GltfNode[];
  meshes?: { primitives: { mode?: number; attributes: Record<string, number>; indices?: number }[] }[];
  accessors?: Accessor[];
  bufferViews?: { buffer: number; byteOffset?: number; byteLength: number; byteStride?: number }[];
  buffers?: { uri?: string; byteLength: number }[];
}

const GLB_MAGIC = 0x46546c67;
const JSON_CHUNK = 0x4e4f534a;
const BINARY_CHUNK = 0x004e4942;

const TRIANGLES = 4;
const TRIANGLE_STRIP = 5;
const TRIANGLE_FAN = 6;

const COMPRESSION = /draco|meshopt/i;

const COMPONENTS: Readonly<Record<number, { read: "getInt8" | "getUint8" | "getInt16" | "getUint16" | "getUint32" | "getFloat32"; bytes: number; max: number }>> = {
  5120: { read: "getInt8", bytes: 1, max: 127 },
  5121: { read: "getUint8", bytes: 1, max: 255 },
  5122: { read: "getInt16", bytes: 2, max: 32767 },
  5123: { read: "getUint16", bytes: 2, max: 65535 },
  5125: { read: "getUint32", bytes: 4, max: 4294967295 },
  5126: { read: "getFloat32", bytes: 4, max: 1 },
};

export function parseGlb(bytes: Uint8Array): PolyMesh {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 12 || view.getUint32(0, true) !== GLB_MAGIC) throw new Error("it is not a GLB file");
  if (view.getUint32(8, true) > bytes.length) throw new Error("the GLB is truncated");
  let json: Gltf | undefined;
  let binary: Uint8Array | undefined;
  for (let at = 12; at + 8 <= bytes.length;) {
    const length = view.getUint32(at, true);
    const type = view.getUint32(at + 4, true);
    const data = bytes.subarray(at + 8, at + 8 + length);
    if (type === JSON_CHUNK) json = readJson(data);
    else if (type === BINARY_CHUNK) binary = data;
    at += 8 + length;
  }
  if (!json) throw new Error("the GLB has no JSON chunk");
  return readScene(json, binary);
}

export function parseGltf(bytes: Uint8Array): PolyMesh {
  return readScene(readJson(bytes));
}

const readJson = (bytes: Uint8Array): Gltf => JSON.parse(new TextDecoder().decode(bytes)) as Gltf;

function readScene(gltf: Gltf, binary?: Uint8Array): PolyMesh {
  const version = gltf.asset?.version ?? "1.0";
  if (!version.startsWith("2.")) throw new Error(`it is glTF version ${version}, only version 2 is read`);
  const compression = gltf.extensionsRequired?.find((e) => COMPRESSION.test(e));
  if (compression) throw new Error(`it is compressed with ${compression}, export it without compression`);

  const out = new MeshBuilder();
  const place = (index: number, parent: Affine): void => {
    const node = item(gltf.nodes, index, "node");
    const transform = compose(parent, nodeTransform(node));
    if (node.mesh !== undefined) addMesh(out, gltf, binary, node.mesh, transform);
    for (const child of node.children ?? []) place(child, transform);
  };
  for (const root of rootNodes(gltf)) place(root, IDENTITY);
  return out.mesh();
}

function rootNodes(gltf: Gltf): number[] {
  const scene = gltf.scenes?.[gltf.scene ?? 0];
  if (scene) return scene.nodes ?? [];
  const children = new Set(gltf.nodes?.flatMap((n) => n.children ?? []));
  return (gltf.nodes ?? []).map((_, i) => i).filter((i) => !children.has(i));
}

function nodeTransform(node: GltfNode): Affine {
  if (node.matrix) return node.matrix.filter((_, i) => i % 4 !== 3);
  const [x, y, z, w] = node.rotation ?? [0, 0, 0, 1];
  const [sx, sy, sz] = node.scale ?? [1, 1, 1];
  return [
    sx * (1 - 2 * (y * y + z * z)), sx * 2 * (x * y + z * w), sx * 2 * (x * z - y * w),
    sy * 2 * (x * y - z * w), sy * (1 - 2 * (x * x + z * z)), sy * 2 * (y * z + x * w),
    sz * 2 * (x * z + y * w), sz * 2 * (y * z - x * w), sz * (1 - 2 * (x * x + y * y)),
    ...(node.translation ?? [0, 0, 0]),
  ];
}

function addMesh(out: MeshBuilder, gltf: Gltf, binary: Uint8Array | undefined, mesh: number, transform: Affine): void {
  const bases = new Map<number, number>();
  for (const { mode = TRIANGLES, attributes, indices } of item(gltf.meshes, mesh, "mesh").primitives) {
    const position = attributes.POSITION;
    if (position === undefined || mode < TRIANGLES || mode > TRIANGLE_FAN) continue;
    // primitives often share one vertex list
    const base = bases.get(position) ?? out.addVertices(readAccessor(gltf, binary, position, 3) as unknown as Vec3[], transform);
    bases.set(position, base);
    const order = indices === undefined
      ? Array.from({ length: item(gltf.accessors, position, "accessor").count }, (_, i) => i)
      : readAccessor(gltf, binary, indices, 1).map((v) => v[0]!);
    out.addFaces(facesOf(mode, order), base, transform);
  }
}

function facesOf(mode: number, order: readonly number[]): number[][] {
  const faces: number[][] = [];
  if (mode === TRIANGLES) {
    for (let i = 0; i + 2 < order.length; i += 3) faces.push([order[i]!, order[i + 1]!, order[i + 2]!]);
    return faces;
  }
  for (let i = 0; i + 2 < order.length; i++) {
    if (mode === TRIANGLE_FAN) faces.push([order[0]!, order[i + 1]!, order[i + 2]!]);
    else faces.push(i % 2 === 0 ? [order[i]!, order[i + 1]!, order[i + 2]!] : [order[i + 1]!, order[i]!, order[i + 2]!]);
  }
  return faces;
}

function readAccessor(gltf: Gltf, binary: Uint8Array | undefined, index: number, width: number): number[][] {
  const accessor = item(gltf.accessors, index, "accessor");
  const component = COMPONENTS[accessor.componentType];
  if (!component) throw new Error(`accessor ${index} has an unknown number type ${accessor.componentType}`);
  if (accessor.sparse) throw new Error("it uses sparse accessors, which are not supported");
  const slice = item(gltf.bufferViews, accessor.bufferView ?? -1, "buffer view");
  const buffer = readBuffer(gltf, binary, slice.buffer);
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const start = (slice.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  const stride = slice.byteStride ?? width * component.bytes;
  if (start + stride * (accessor.count - 1) + width * component.bytes > buffer.length) throw new Error(`buffer ${slice.buffer} is truncated`);
  return Array.from({ length: accessor.count }, (_, i) =>
    Array.from({ length: width }, (_, k) => {
      const value = view[component.read](start + i * stride + k * component.bytes, true);
      return accessor.normalized ? Math.max(value / component.max, -1) : value;
    }));
}

const decoded = new WeakMap<object, Uint8Array>();

function readBuffer(gltf: Gltf, binary: Uint8Array | undefined, index: number): Uint8Array {
  const buffer = item(gltf.buffers, index, "buffer");
  if (buffer.uri === undefined) {
    if (!binary) throw new Error(`buffer ${index} has no data`);
    return binary;
  }
  const data = /^data:[^,]*;base64,(.*)$/s.exec(buffer.uri)?.[1];
  if (data === undefined) throw new Error(`its geometry is in another file, ${buffer.uri}; export it as GLB`);
  const known = decoded.get(buffer);
  if (known) return known;
  const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
  decoded.set(buffer, bytes);
  return bytes;
}

function item<T>(list: readonly T[] | undefined, index: number, what: string): T {
  const found = list?.[index];
  if (found === undefined) throw new Error(`${what} ${index} is missing`);
  return found;
}
