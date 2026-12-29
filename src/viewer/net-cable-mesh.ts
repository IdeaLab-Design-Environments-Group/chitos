import * as THREE from "three";
import { CORE_RADIUS, roundCorners, type WireShape } from "../threading/cable-geometry.js";
import type { Vec3 } from "../schema/route-result.js";

const BEND = 0.8;
const BEND_STEPS = 6;
const CORE_COLOR = "#c7905a";
const SOLDER_COLOR = "#c4c8ce";
const SOLDER = new THREE.SphereGeometry(0.6, 12, 8).scale(1, 1, 0.7);

const matte = (roughness: number, look: THREE.MeshStandardMaterialParameters = {}): THREE.MeshStandardMaterial =>
  new THREE.MeshStandardMaterial({ vertexColors: true, roughness, ...look });
const twoSided = { side: THREE.DoubleSide };

/** The solid materials, their colours in the vertices. Kept over rebuilt models, so that no shader is compiled again. */
export function makePaints() {
  return {
    metal: matte(0.35, { metalness: 0.6 }),
    wire: matte(0.45),
    fab: matte(0.5, { metalness: 0.2 }),
    pad: matte(0.5, twoSided),
    body: matte(0.6, twoSided),
    housing: matte(0.7, twoSided),
    rim: matte(0.8, twoSided),
  };
}

export type Paints = ReturnType<typeof makePaints>;

/** Something solid on a tile. Its geometry may be shared; `at` places it. */
export interface Piece {
  paint: keyof Paints;
  color: THREE.ColorRepresentation;
  geometry: THREE.BufferGeometry;
  at?: THREE.Matrix4;
}

/** Also where each piece ends in the index */
function mergeGeometry(pieces: readonly Piece[]): { geometry: THREE.BufferGeometry; ends: number[] } {
  const vertices = pieces.map(({ geometry }) => geometry.getAttribute("position").count);
  const total = vertices.reduce((sum, n) => sum + n, 0);
  const [position, normal, color] = [new Float32Array(3 * total), new Float32Array(3 * total), new Float32Array(3 * total)];
  const index = new Uint32Array(pieces.reduce((sum, { geometry }, i) => sum + (geometry.index?.count ?? vertices[i]!), 0));
  let [start, filled] = [0, 0];
  const ends = pieces.map((piece, i) => {
    const { geometry, at } = piece;
    const end = start + vertices[i]!;
    position.set(geometry.getAttribute("position").array, 3 * start);
    normal.set(geometry.getAttribute("normal").array, 3 * start);
    if (at) {
      new THREE.BufferAttribute(position.subarray(3 * start, 3 * end), 3).applyMatrix4(at);
      new THREE.BufferAttribute(normal.subarray(3 * start, 3 * end), 3).applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(at));
    }
    const { r, g, b } = new THREE.Color(piece.color);
    for (let k = 3 * start; k < 3 * end; k += 3) {
      color[k] = r;
      color[k + 1] = g;
      color[k + 2] = b;
    }
    const corners = geometry.index?.array;
    const count = corners?.length ?? end - start;
    for (let k = 0; k < count; k++) index[filled + k] = start + (corners ? corners[k]! : k);
    filled += count;
    start = end;
    return filled;
  });
  const geometry = new THREE.BufferGeometry()
    .setAttribute("position", new THREE.BufferAttribute(position, 3))
    .setAttribute("normal", new THREE.BufferAttribute(normal, 3))
    .setAttribute("color", new THREE.BufferAttribute(color, 3))
    .setIndex(new THREE.BufferAttribute(index, 1));
  return { geometry, ends };
}

export interface Merged<P extends Piece> {
  mesh: THREE.Mesh;
  pieces: readonly P[];
  /** Where each piece ends in the mesh's index */
  ends: readonly number[];
}

/** One mesh per paint, with its pieces in the order given */
export function mergePieces<P extends Piece>(pieces: readonly P[], paints: Paints): Merged<P>[] {
  return [...new Set(pieces.map((p) => p.paint))].map((paint) => {
    const own = pieces.filter((p) => p.paint === paint);
    const { geometry, ends } = mergeGeometry(own);
    return { mesh: new THREE.Mesh(geometry, paints[paint]), pieces: own, ends };
  });
}

/** A round wire along a path, bends rounded and ends closed. Null for a path without length. */
export function wireGeometry(path: readonly Vec3[], radius: number, sides = 14): THREE.BufferGeometry | null {
  const points = roundCorners(path, BEND, BEND_STEPS).map((p) => new THREE.Vector3(...p));
  const last = points.length - 1;
  if (last < 1) return null;
  const position: number[] = [];
  const normal: number[] = [];
  const index: number[] = [];
  const tangentAt = (i: number): THREE.Vector3 => points[Math.min(i + 1, last)]!.clone().sub(points[Math.max(i - 1, 0)]!).normalize();

  let tangent = tangentAt(0);
  const [x, y, z] = tangent.toArray().map(Math.abs) as [number, number, number];
  const aside = z <= Math.min(x, y) ? new THREE.Vector3(0, 0, 1) : y <= x ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
  const across = aside.cross(tangent).cross(tangent).normalize();
  const up = new THREE.Vector3();
  const circle = Array.from({ length: sides }, (_, k) => (2 * Math.PI * k) / sides).map((angle) => [-Math.cos(angle), Math.sin(angle)] as const);
  /** The first vertex of a new ring, facing outwards unless told otherwise */
  const ring = (at: THREE.Vector3, facing?: THREE.Vector3): number => {
    const first = position.length / 3;
    up.crossVectors(tangent, across);
    for (const [u, v] of circle) {
      const [dx, dy, dz] = [u * across.x + v * up.x, u * across.y + v * up.y, u * across.z + v * up.z];
      position.push(at.x + radius * dx, at.y + radius * dy, at.z + radius * dz);
      if (facing) normal.push(facing.x, facing.y, facing.z);
      else normal.push(dx, dy, dz);
    }
    return first;
  };

  const start = ring(points[0]!, tangent.clone().negate());
  for (let k = 1; k < sides - 1; k++) index.push(start, start + k, start + k + 1);
  const turn = new THREE.Quaternion();
  points.forEach((point, i) => {
    const next = tangentAt(i);
    // carried along without twisting
    across.applyQuaternion(turn.setFromUnitVectors(tangent, next));
    tangent = next;
    const here = ring(point);
    const before = here - sides;
    for (let k = 0; k < sides && i > 0; k++) {
      const after = (k + 1) % sides;
      index.push(before + k, here + k, before + after, here + k, here + after, before + after);
    }
  });
  const end = ring(points[last]!, tangent);
  for (let k = 1; k < sides - 1; k++) index.push(end, end + k + 1, end + k);
  return new THREE.BufferGeometry()
    .setAttribute("position", new THREE.Float32BufferAttribute(position, 3))
    .setAttribute("normal", new THREE.Float32BufferAttribute(normal, 3))
    .setIndex(index);
}

/** A finished cable: a bare end with a drop of solder, then the insulated wire and the other end */
export function cablePieces({ jacket, cores }: WireShape, radius: number, color: string): { start: Piece[]; rest: Piece[] } {
  const [start = [], end = []] = cores.map((path): Piece[] => {
    const core = wireGeometry(path, CORE_RADIUS, 8);
    return [
      ...(core ? [{ paint: "metal", color: CORE_COLOR, geometry: core } as const] : []),
      { paint: "metal", color: SOLDER_COLOR, geometry: SOLDER, at: new THREE.Matrix4().makeTranslation(...path[path.length - 1]!) },
    ];
  });
  const wire = wireGeometry(jacket, radius);
  return { start, rest: [...(wire ? [{ paint: "wire", color, geometry: wire } as const] : []), ...end] };
}
