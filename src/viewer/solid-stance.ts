import * as THREE from "three";
import type { PatternTile } from "../schema/design.js";
import { area } from "../geometry/polygon.js";
import type { Tile, Vec3 } from "../schema/route-result.js";

/** How the tiles are shown */
export interface Stance {
  turn: THREE.Quaternion;
  /** Towards the viewer, of length 1 */
  from: THREE.Vector3;
}

/** A flat side of a solid, with sizes for a solid whose surface is 1 */
interface Side {
  normal: THREE.Vector3;
  offset: number;
  area: number;
}

/** Lying outside down on the first tile, from which a net folds */
export const LYING: Stance = { turn: new THREE.Quaternion(1, 0, 0, 0), from: new THREE.Vector3(0.75, -1, 0.75).normalize() };

/** Cosine from which two sides face the same way */
const SAME_WAY = 0.9999;
/** Difference in offset that rounding in a file may make */
const ROUNDING = 0.01;

const PITCH = (28 * Math.PI) / 180;
/** Degrees about the vertical; the first is used unless another shows clearly more of the solid */
const YAWS = [32, 62, -28, -62];
const CLEARLY = 1.15;

const isSame = (a: Side, b: Side): boolean =>
  a.normal.dot(b.normal) > SAME_WAY && Math.abs(a.offset - b.offset) < ROUNDING;

/** Square to a flat polygon, as long as its area */
function areaVector(points: readonly THREE.Vector3[]): THREE.Vector3 {
  const [first, ...rest] = points.map((p) => p.clone().sub(points[0]!));
  return rest.reduce((sum, p, i) => sum.add((rest[i - 1] ?? first!).clone().cross(p)), new THREE.Vector3()).divideScalar(2);
}

/** The sides of a solid */
function sidesOf(polygons: readonly (readonly Vec3[])[]): Side[] {
  const origin = new THREE.Vector3(...polygons[0]![0]!);
  const parts = polygons.map((polygon) => polygon.map((p) => new THREE.Vector3(...p).sub(origin)))
    .map((points) => ({ point: points[0]!, across: areaVector(points) }));
  const surface = parts.reduce((sum, { across }) => sum + across.length(), 0);
  const sides: Side[] = [];
  for (const { point, across } of parts) {
    const area = across.length() / surface;
    const normal = across.normalize();
    const part = { normal, offset: point.dot(normal) / Math.sqrt(surface), area };
    const side = sides.find((s) => isSame(s, part));
    if (side) side.area += area;
    else sides.push(part);
  }
  return sides;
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

/** The solid as its pattern stands it, z up. The tiles come lying on the first one, so its pose is the turn. */
export function stanceOf(pattern: readonly PatternTile[] | null): Stance {
  if (!pattern || pattern.length === 0) return LYING;
  return { turn: poseOf(pattern[0]!), from: bestView(sidesOf(pattern.map((t) => t.folded))) };
}

function poseOf({ flat, folded }: PatternTile): THREE.Quaternion {
  const basis = (points: readonly THREE.Vector3[]): THREE.Matrix4 => {
    const along = points[1]!.clone().sub(points[0]!).normalize();
    const up = areaVector(points).normalize();
    return new THREE.Matrix4().makeBasis(along, up.clone().cross(along), up);
  };
  const [from, to] = [basis(flat.map(([x, y]) => new THREE.Vector3(x, y, 0))), basis(folded.map((p) => new THREE.Vector3(...p)))];
  return new THREE.Quaternion().setFromRotationMatrix(to.multiply(from.transpose()));
}

/** The tile that the solid stands on: the largest downward area */
export function baseOf(tiles: readonly Tile[], { turn }: Stance): number {
  const down = tiles.map(({ flat, rotation }) => -area(flat) * new THREE.Vector3(...rotation.map((row) => row[2])).applyQuaternion(turn).z);
  // on a tie the first, whatever the rounding
  return Math.max(0, down.findIndex((d) => d > Math.max(...down) * 0.999));
}
