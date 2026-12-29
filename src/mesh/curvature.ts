import { cornerAngle, type Topology } from "./mesh.js";

/** Angles up to this count as flat (rad) */
export const FLAT_EPS = 1e-6;

/** By how much the angles round each vertex fall short of a full turn (rad), 0 if flat or on the boundary. Negative at a saddle. */
export function angleDefects({ vertices, faces, boundaryVertices }: Topology): number[] {
  const sums = vertices.map(() => 0);
  for (const face of faces) {
    face.forEach((v, k) => { sums[v]! += cornerAngle(vertices[v]!, vertices[face[(k + 1) % 3]!]!, vertices[face[(k + 2) % 3]!]!); });
  }
  return sums.map((sum, v) => {
    const defect = 2 * Math.PI - sum;
    return boundaryVertices.has(v) || Math.abs(defect) <= FLAT_EPS ? 0 : defect;
  });
}
