import type { PolyMesh } from "../../schema/design.js";
import type { Vec3 } from "../../schema/route-result.js";

/** Images of the x, y and z axes, then the offset: 12 numbers */
export type Affine = readonly number[];

export const IDENTITY: Affine = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];

export function applyAffine(m: Affine, [x, y, z]: Vec3): Vec3 {
  return [
    m[0]! * x + m[3]! * y + m[6]! * z + m[9]!,
    m[1]! * x + m[4]! * y + m[7]! * z + m[10]!,
    m[2]! * x + m[5]! * y + m[8]! * z + m[11]!,
  ];
}

/** `inner` first, then `outer` */
export function compose(outer: Affine, inner: Affine): Affine {
  const origin = applyAffine(outer, [0, 0, 0]);
  const axes = [0, 3, 6].flatMap((k) =>
    applyAffine(outer, [inner[k]!, inner[k + 1]!, inner[k + 2]!]).map((c, i) => c - origin[i]!));
  return [...axes, ...applyAffine(outer, [inner[9]!, inner[10]!, inner[11]!])];
}

function mirrors(m: Affine): boolean {
  return m[0]! * (m[4]! * m[8]! - m[5]! * m[7]!) - m[1]! * (m[3]! * m[8]! - m[5]! * m[6]!) + m[2]! * (m[3]! * m[7]! - m[4]! * m[6]!) < 0;
}

/** Collects placed copies of meshes into one */
export class MeshBuilder {
  private readonly vertices: Vec3[] = [];
  private readonly faces: number[][] = [];

  mesh(): PolyMesh {
    return { vertices: this.vertices, faces: this.faces };
  }

  /** Adds vertices, returns the index of the first */
  addVertices(vertices: readonly Vec3[], m: Affine): number {
    const base = this.vertices.length;
    for (const v of vertices) this.vertices.push(applyAffine(m, v));
    return base;
  }

  /** Faces turn over under a mirror so they keep facing outward. */
  addFaces(faces: readonly (readonly number[])[], base: number, m: Affine): void {
    const flip = mirrors(m);
    for (const f of faces) {
      const face = f.map((v) => v + base);
      this.faces.push(flip ? face.reverse() : face);
    }
  }
}
