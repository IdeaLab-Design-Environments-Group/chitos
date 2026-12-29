/** Mesh file bytes to polygons, as the file has them. Welding and repair happen in the C++ core. */
import { AppError } from "../base/errors.js";
import type { PolyMesh } from "../schema/design.js";
import { parseGlb, parseGltf } from "./formats/gltf.js";
import { parseObj } from "./formats/obj.js";
import { parseOff } from "./formats/off.js";
import { parsePly } from "./formats/ply.js";
import { parseStl } from "./formats/stl.js";
import { parse3mf } from "./formats/threemf.js";

const PARSERS: Readonly<Record<string, (bytes: Uint8Array) => PolyMesh | Promise<PolyMesh>>> = {
  stl: parseStl,
  obj: parseObj,
  ply: parsePly,
  off: parseOff,
  "3mf": parse3mf,
  glb: parseGlb,
  gltf: parseGltf,
};

/** File extensions importMesh reads, without the dot */
export const MESH_EXTENSIONS: readonly string[] = Object.keys(PARSERS);

const SUPPORTED = `Supported formats: ${MESH_EXTENSIONS.map((e) => e.toUpperCase()).join(", ")}.`;

/** Reads a mesh file by its extension. Throws AppError("parse"). */
export async function importMesh(name: string, bytes: Uint8Array): Promise<PolyMesh> {
  const ext = /\.([^.]+)$/.exec(name)?.[1]?.toLowerCase() ?? "";
  const parse = Object.hasOwn(PARSERS, ext) ? PARSERS[ext] : undefined;
  if (!parse) throw new AppError("parse", `${name} is not a mesh file chitos can read. ${SUPPORTED}`);
  try {
    if (bytes.length === 0) throw new Error("the file is empty");
    const mesh = await parse(bytes);
    checkMesh(mesh);
    return mesh;
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err);
    throw new AppError("parse", `Could not read ${name}: ${why}. ${SUPPORTED}`, err);
  }
}

function checkMesh({ vertices, faces }: PolyMesh): void {
  if (faces.length === 0) throw new Error("there are no faces in it");
  const badVertex = vertices.findIndex((v) => !v.every(Number.isFinite));
  if (badVertex >= 0) throw new Error(`vertex ${badVertex} is not three numbers`);
  faces.forEach((face, i) => {
    if (face.length < 3) throw new Error(`face ${i + 1} has ${face.length} corners`);
    for (const v of face) {
      if (!Number.isInteger(v) || v < 0 || v >= vertices.length) {
        throw new Error(`face ${i + 1} uses vertex ${v} but there are ${vertices.length} vertices`);
      }
    }
  });
}
