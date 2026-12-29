import type { PolyMesh } from "../../schema/design.js";
import type { Vec3 } from "../../schema/route-result.js";

const HEADER_BYTES = 84;
const TRIANGLE_BYTES = 50;

export function parseStl(bytes: Uint8Array): PolyMesh {
  return isBinary(bytes) ? parseBinary(bytes) : parseAscii(new TextDecoder().decode(bytes));
}

const viewOf = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

/** Some binary headers start with "solid", so the size decides first. */
function isBinary(bytes: Uint8Array): boolean {
  if (bytes.length >= HEADER_BYTES && bytes.length === HEADER_BYTES + TRIANGLE_BYTES * viewOf(bytes).getUint32(80, true)) {
    return true;
  }
  const head = bytes.subarray(0, 512);
  return head.includes(0) || !/^\s*(solid|facet)/i.test(new TextDecoder().decode(head));
}

function parseBinary(bytes: Uint8Array): PolyMesh {
  if (bytes.length < HEADER_BYTES) throw new Error(`it is ${bytes.length} bytes, too short for an STL`);
  const view = viewOf(bytes);
  const count = view.getUint32(80, true);
  if (bytes.length < HEADER_BYTES + TRIANGLE_BYTES * count) {
    throw new Error(`the binary STL is truncated: ${bytes.length} bytes for ${count} triangles`);
  }
  const vertices: Vec3[] = [];
  for (let t = 0; t < count; t++) {
    for (let corner = 0; corner < 3; corner++) {
      const at = HEADER_BYTES + TRIANGLE_BYTES * t + 12 + 12 * corner;
      vertices.push([view.getFloat32(at, true), view.getFloat32(at + 4, true), view.getFloat32(at + 8, true)]);
    }
  }
  return soup(vertices);
}

function parseAscii(text: string): PolyMesh {
  const vertices: Vec3[] = [];
  for (const m of text.matchAll(/\bvertex\s+(\S+)\s+(\S+)\s+(\S+)/gi)) {
    vertices.push([Number(m[1]), Number(m[2]), Number(m[3])]);
  }
  if (vertices.length % 3 !== 0) throw new Error(`the ASCII STL has ${vertices.length} vertices, not three per facet`);
  return soup(vertices);
}

function soup(vertices: Vec3[]): PolyMesh {
  return { vertices, faces: Array.from({ length: vertices.length / 3 }, (_, t) => [3 * t, 3 * t + 1, 3 * t + 2]) };
}
