import { cross, length, sub, type Vec3 } from "../geometry/vec3.js";
import type { Triangle, TriMesh } from "./types.js";

/** mm. Vertices this near in x, y and z are one */
const WELD = 1e-4;
/** mm² */
const NO_AREA = 1e-8;

export function weldVertices(mesh: TriMesh): TriMesh {
  const cells = new Map<string, number>();
  const vertices: Vec3[] = [];
  const near = [-1, 0, 1];
  const find = (v: Vec3, [x, y, z]: readonly number[]): number | undefined => {
    for (const dx of near) for (const dy of near) for (const dz of near) {
      const id = cells.get(`${x! + dx},${y! + dy},${z! + dz}`);
      if (id === undefined) continue;
      const w = vertices[id]!;
      if (Math.abs(w.x - v.x) <= WELD && Math.abs(w.y - v.y) <= WELD && Math.abs(w.z - v.z) <= WELD) return id;
    }
    return undefined;
  };
  const weldedAs = mesh.vertices.map((v) => {
    const cell = [v.x, v.y, v.z].map((c) => Math.round(c / WELD));
    const known = cells.get(cell.join(",")) ?? find(v, cell);
    if (known !== undefined) return known;
    cells.set(cell.join(","), vertices.length);
    return vertices.push(v) - 1;
  });
  return { vertices, faces: mesh.faces.map((face) => face.map((v) => weldedAs[v]!) as Triangle) };
}

/** Leaves out faces without area, and vertices of no face. */
export function dropDegenerates({ vertices, faces }: TriMesh): TriMesh {
  const twiceArea = ([a, b, c]: Triangle): number => length(cross(sub(vertices[b]!, vertices[a]!), sub(vertices[c]!, vertices[a]!)));
  return withoutStrays({ vertices, faces: faces.filter((f) => new Set(f).size === 3 && twiceArea(f) > 2 * NO_AREA) });
}

function withoutStrays({ vertices, faces }: TriMesh): TriMesh {
  const used = new Set(faces.flat());
  const idOf = new Map<number, number>();
  const kept = vertices.filter((_, v) => used.has(v) && idOf.set(v, idOf.size));
  return { vertices: kept, faces: faces.map((face) => face.map((v) => idOf.get(v)!) as Triangle) };
}
