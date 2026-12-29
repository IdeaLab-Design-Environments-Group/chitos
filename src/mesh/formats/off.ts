import type { PolyMesh } from "../../schema/design.js";
import type { Vec3 } from "../../schema/route-result.js";

/** ASCII OFF, with or without normals, colours and texture coordinates */
export function parseOff(bytes: Uint8Array): PolyMesh {
  const text = new TextDecoder().decode(bytes).replace(/#.*/g, "");
  const header = /^\s*(?:ST)?C?N?OFF/.exec(text)?.[0] ?? "";
  if (/^\s*BINARY/.test(text.slice(header.length))) throw new Error("it is a binary OFF, only text OFF is read");
  const rows = text
    .slice(header.length)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "")
    .map((line) => line.split(/\s+/).map(Number));
  const [vertexCount, faceCount] = rows[0] ?? [];
  if (!Number.isInteger(vertexCount) || !Number.isInteger(faceCount)) throw new Error("there are no vertex and face counts");
  const vertexRows = rows.slice(1, 1 + vertexCount!);
  const faceRows = rows.slice(1 + vertexCount!, 1 + vertexCount! + faceCount!);
  if (vertexRows.length + faceRows.length < vertexCount! + faceCount!) {
    throw new Error(`it ends early: ${vertexCount} vertices and ${faceCount} faces are announced`);
  }
  return {
    vertices: vertexRows.map((r): Vec3 => [r[0]!, r[1]!, r[2]!]),
    faces: faceRows.map((r, i) => {
      if (r.length <= r[0]!) throw new Error(`face ${i + 1} lists ${r.length - 1} of its ${r[0]} corners`);
      return r.slice(1, 1 + r[0]!);
    }),
  };
}
