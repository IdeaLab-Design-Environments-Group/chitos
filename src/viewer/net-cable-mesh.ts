import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { CORE_RADIUS, roundCorners, type WireShape } from "../threading/cable-geometry.js";
import type { Vec3 } from "../schema/route-result.js";

const BEND = 0.8;
const BEND_STEPS = 6;
const SOLDER_RADIUS = 0.6;

/** Straight between the given points, with a ring of the tube on each */
class Polyline extends THREE.Curve<THREE.Vector3> {
  constructor(private readonly points: readonly THREE.Vector3[]) {
    super();
  }
  override getPoint(t: number, target = new THREE.Vector3()): THREE.Vector3 {
    const at = Math.min(1, Math.max(0, t)) * (this.points.length - 1);
    const i = Math.min(Math.floor(at), this.points.length - 2);
    return target.lerpVectors(this.points[i]!, this.points[i + 1]!, at - i);
  }
  override getUtoTmapping(u: number): number {
    return u;
  }
}

/** A round wire along a path, bends rounded and ends closed. Null for a path without length. */
export function wireGeometry(path: readonly Vec3[], radius: number, sides = 14): THREE.BufferGeometry | null {
  const points = roundCorners(path, BEND, BEND_STEPS).map((p) => new THREE.Vector3(...p));
  if (points.length < 2) return null;
  const cap = (at: THREE.Vector3, from: THREE.Vector3): THREE.BufferGeometry => {
    const out = at.clone().sub(from).normalize();
    return new THREE.CircleGeometry(radius, sides)
      .applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), out))
      .translate(at.x, at.y, at.z);
  };
  return merge([
    new THREE.TubeGeometry(new Polyline(points), points.length - 1, radius, sides, false),
    cap(points[0]!, points[1]!),
    cap(points[points.length - 1]!, points[points.length - 2]!),
  ]);
}

function merge(parts: readonly THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = mergeGeometries([...parts]);
  for (const part of parts) part.dispose();
  return merged;
}

export interface CableMaterials {
  core: THREE.Material;
  solder: THREE.Material;
}

/** A finished cable: insulated wire ("jacket"), bare ends and a drop of solder on each ("start" and "end") */
export function cableMesh({ jacket, cores }: WireShape, radius: number, insulation: THREE.Material, { core, solder }: CableMaterials): THREE.Group {
  const group = new THREE.Group();
  group.name = "cable";
  const add = (name: string, geometry: THREE.BufferGeometry | null, material: THREE.Material): void => {
    if (!geometry) return;
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    group.add(mesh);
  };
  add("jacket", wireGeometry(jacket, radius), insulation);
  cores.forEach((path, i) => {
    const name = i === 0 ? "start" : "end";
    add(name, wireGeometry(path, CORE_RADIUS, 8), core);
    const [x, y, z] = path[path.length - 1]!;
    add(name, new THREE.SphereGeometry(SOLDER_RADIUS, 12, 8).scale(1, 1, 0.7).translate(x, y, z), solder);
  });
  return group;
}
