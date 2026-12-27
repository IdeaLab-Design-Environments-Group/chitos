import * as THREE from "three";
import type { PolyMesh } from "../model/design.js";
import { area } from "../model/polygon.js";
import type { Tile, Vec3 } from "../model/route-result.js";

/** How the tiles are shown */
export interface Stance {
  turn: THREE.Quaternion;
  /** Towards the viewer, of length 1 */
  from: THREE.Vector3;
}

/** A flat side of a solid, with sizes for a solid whose surface is 1 */
interface Side {
  normal: THREE.Vector3;
  /** How far it lies from the middle of the surface */
  offset: number;
  area: number;
}

/** Lying outside down on the first tile, from which a net folds */
export const LYING: Stance = { turn: new THREE.Quaternion(1, 0, 0, 0), from: new THREE.Vector3(0.75, -1, 0.75).normalize() };

/** Cosine from which two sides face the same way */
const SAME_WAY = 0.9999;
/** Difference in offset or area that rounding in a file may make */
const ROUNDING = 0.01;
/** Cosine from which two sides are too parallel to fix a turn */
const PARALLEL = 0.99;

const PITCH = (28 * Math.PI) / 180;
/** Degrees about the vertical; the first is used unless another shows clearly more of the solid */
const YAWS = [32, 62, -28, -62];
const CLEARLY = 1.15;

const isSame = (a: Side, b: Side, normal = a.normal): boolean =>
  normal.dot(b.normal) > SAME_WAY && Math.abs(a.offset - b.offset) < ROUNDING;

/** The sides of a solid, largest first; null if there are more than `most` */
function sidesOf(polygons: readonly (readonly Vec3[])[], most: number): Side[] | null {
  const parts: { normal: THREE.Vector3; point: THREE.Vector3; area: number }[] = [];
  const middle = new THREE.Vector3();
  let total = 0;
  for (const polygon of polygons) {
    const [first, ...rest] = polygon.map((p) => new THREE.Vector3(...p));
    const fan = rest.slice(1).map((p, i) => ({
      cross: new THREE.Vector3().crossVectors(rest[i]!.clone().sub(first!), p.clone().sub(first!)),
      centre: first!.clone().add(rest[i]!).add(p).divideScalar(3),
    }));
    const across = fan.reduce((sum, t) => sum.add(t.cross), new THREE.Vector3());
    const area = across.length() / 2;
    if (area === 0) continue;
    const normal = across.normalize();
    for (const { cross, centre } of fan) middle.addScaledVector(centre, cross.dot(normal) / 2);
    total += area;
    parts.push({ normal, point: first!, area });
  }
  middle.divideScalar(total);
  const sides: Side[] = [];
  for (const { normal, point, area } of parts) {
    const part = { normal, offset: point.sub(middle).dot(normal) / Math.sqrt(total), area: area / total };
    const side = sides.find((s) => isSame(s, part));
    if (side) side.area += part.area;
    else if (sides.push(part) > most) return null;
  }
  return sides.sort((a, b) => b.area - a.area);
}

function frame(a: THREE.Vector3, b: THREE.Vector3): THREE.Matrix4 {
  const across = new THREE.Vector3().crossVectors(a, b).normalize();
  return new THREE.Matrix4().makeBasis(a, across, new THREE.Vector3().crossVectors(a, across));
}

/** The turn that lays every side of the solid on one of the file's; of several, the one nearest to lying flat */
function fileTurn(solid: readonly Side[], file: readonly Side[]): THREE.Quaternion | null {
  if (solid.length !== file.length) return null;
  const a = solid[0];
  const b = a && solid.find((s) => Math.abs(s.normal.dot(a.normal)) < PARALLEL);
  if (!b) return null;
  const home = frame(a.normal, b.normal).transpose();
  let best: THREE.Quaternion | null = null;
  for (const p of file) for (const q of file) {
    if (Math.abs(p.normal.dot(q.normal)) >= PARALLEL) continue;
    const turn = new THREE.Quaternion().setFromRotationMatrix(frame(p.normal, q.normal).multiply(home));
    if (best && turn.angleTo(LYING.turn) >= best.angleTo(LYING.turn) - 1e-6) continue;
    const fits = solid.every((side) => {
      const normal = side.normal.clone().applyQuaternion(turn);
      return file.some((other) => isSame(side, other, normal) && Math.abs(side.area - other.area) < ROUNDING);
    });
    if (fits) best = turn;
  }
  return best;
}

/** Favours several sides in sight over one large one */
function bestView(sides: readonly Side[]): THREE.Vector3 {
  const shown = (from: THREE.Vector3): number => sides.reduce((sum, { normal, area }) => sum + Math.sqrt(area * Math.max(0, normal.dot(from))), 0);
  const [first, ...others] = YAWS.map((degrees) => {
    const yaw = (degrees * Math.PI) / 180;
    return new THREE.Vector3(Math.sin(yaw) * Math.cos(PITCH), -Math.cos(yaw) * Math.cos(PITCH), Math.sin(PITCH));
  });
  return others.reduce((best, from) => (shown(from) > CLEARLY * shown(best) ? from : best), first!);
}

const known = new WeakMap<readonly Tile[], { mesh: PolyMesh; stance: Stance | null }>();

/** The folded tiles the way the file has the solid, z up. Null if they are not that solid, such as a simplified one. */
export function stanceOf(tiles: readonly Tile[], mesh: PolyMesh): Stance | null {
  const last = known.get(tiles);
  if (last?.mesh === mesh) return last.stance;
  const solid = sidesOf(tiles.map((t) => t.folded), Infinity)!;
  const file = sidesOf(mesh.faces.map((face) => face.map((v) => mesh.vertices[v]!)), solid.length);
  const turn = file && fileTurn(solid, file);
  const stance = turn && { turn, from: bestView(file) };
  known.set(tiles, { mesh, stance });
  return stance;
}

/** The tile that the solid stands on: the largest downward area */
export function baseOf(tiles: readonly Tile[], { turn }: Stance): number {
  const down = tiles.map(({ flat, rotation }) => -area(flat) * new THREE.Vector3(...rotation.map((row) => row[2])).applyQuaternion(turn).z);
  // on a tie the first, whatever the rounding
  return Math.max(0, down.findIndex((d) => d > Math.max(...down) * 0.999));
}
