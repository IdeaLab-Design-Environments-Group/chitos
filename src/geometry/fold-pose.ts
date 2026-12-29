import type { Mat3, Tile, Vec2, Vec3 } from "../schema/route-result.js";

/** Where a tile is: rotation * [x, y, z] + offset, z up from its inner side */
export interface Pose {
  rotation: Mat3;
  offset: Vec3;
}

function turn([kx, ky, kz]: Vec3, angle: number): Mat3 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const v = 1 - c;
  return [
    [c + kx * kx * v, kx * ky * v - kz * s, kx * kz * v + ky * s],
    [ky * kx * v + kz * s, c + ky * ky * v, ky * kz * v - kx * s],
    [kz * kx * v - ky * s, kz * ky * v + kx * s, c + kz * kz * v],
  ];
}

function rotate(m: Mat3, p: Vec3): Vec3 {
  const row = (r: Vec3): number => r[0] * p[0] + r[1] * p[1] + r[2] * p[2];
  return [row(m[0]), row(m[1]), row(m[2])];
}

function multiply(a: Mat3, b: Mat3): Mat3 {
  const row = (r: Vec3): Vec3 => [
    r[0] * b[0][0] + r[1] * b[1][0] + r[2] * b[2][0],
    r[0] * b[0][1] + r[1] * b[1][1] + r[2] * b[2][1],
    r[0] * b[0][2] + r[1] * b[1][2] + r[2] * b[2][2],
  ];
  return [row(a[0]), row(a[1]), row(a[2])];
}

function axisAngle(m: Mat3): { axis: Vec3; angle: number } {
  const v: Vec3 = [m[2][1] - m[1][2], m[0][2] - m[2][0], m[1][0] - m[0][1]];
  const sin2 = Math.hypot(...v);
  const cos2 = m[0][0] + m[1][1] + m[2][2] - 1;
  if (sin2 > 1e-6) return { axis: [v[0] / sin2, v[1] / sin2, v[2] / sin2], angle: Math.atan2(sin2, cos2) };
  if (cos2 > 0) return { axis: [0, 0, 1], angle: 0 };
  // a half turn has no antisymmetric part; its axis is the largest column of m + I
  const i = [0, 1, 2].reduce((best, k) => (m[k]![k]! > m[best]![best]! ? k : best), 0);
  const column = [0, 1, 2].map((k) => m[k]![i]! + (k === i ? 1 : 0)) as [number, number, number];
  const length = Math.hypot(...column);
  return { axis: [column[0] / length, column[1] / length, column[2] / length], angle: Math.PI };
}

/** The pose that turns by `rotation` and carries flat point `from` to `to` */
function poseThrough(rotation: Mat3, from: Vec2, to: Vec3): Pose {
  const turned = rotate(rotation, [from[0], from[1], 0]);
  return { rotation, offset: [to[0] - turned[0], to[1] - turned[1], to[2] - turned[2]] };
}

/** A sheet's root on its way from the flat plane to its folded pose, turning about its middle */
function rootPose(tile: Tile, t: number): Pose {
  const n = tile.flat.length;
  const middle: Vec2 = [tile.flat.reduce((s, p) => s + p[0], 0) / n, tile.flat.reduce((s, p) => s + p[1], 0) / n];
  const end = applyPose(tile, middle);
  const { axis, angle } = axisAngle(tile.rotation);
  return poseThrough(turn(axis, t * angle), middle, [
    middle[0] + t * (end[0] - middle[0]), middle[1] + t * (end[1] - middle[1]), t * end[2],
  ]);
}

function hingePose({ a, b, foldAngle }: NonNullable<Tile["hinge"]>, t: number): Pose {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const axis: Vec3 = [(b[0] - a[0]) / length, (b[1] - a[1]) / length, 0];
  return poseThrough(turn(axis, t * foldAngle), a, [a[0], a[1], 0]);
}

/** Every tile's pose at fold fraction t, in tile order */
export function foldPoses(tiles: readonly Tile[], t: number): Pose[] {
  const poses = new Map<number, Pose>();
  const poseOf = (i: number): Pose => {
    const known = poses.get(i);
    if (known) return known;
    const tile = tiles[i]!;
    let pose: Pose;
    if (tile.hinge === null) pose = rootPose(tile, t);
    else {
      const parent = poseOf(tile.parent);
      const own = hingePose(tile.hinge, t);
      const o = rotate(parent.rotation, own.offset);
      pose = {
        rotation: multiply(parent.rotation, own.rotation),
        offset: [o[0] + parent.offset[0], o[1] + parent.offset[1], o[2] + parent.offset[2]],
      };
    }
    poses.set(i, pose);
    return pose;
  };
  return tiles.map((_, i) => poseOf(i));
}

/** A tile point, z mm above the tile's inner side */
export function applyPose({ rotation, offset }: Pose, p: Vec2, z = 0): Vec3 {
  const q = rotate(rotation, [p[0], p[1], z]);
  return [q[0] + offset[0], q[1] + offset[1], q[2] + offset[2]];
}

/** Undoes applyPose: x and y on the flat pattern, and the height above the tile's inner side */
export function flatPoint({ rotation: [a, b, c], offset }: Pose, p: Vec3): Vec3 {
  const [x, y, z] = [p[0] - offset[0], p[1] - offset[1], p[2] - offset[2]];
  return [a[0] * x + b[0] * y + c[0] * z, a[1] * x + b[1] * y + c[1] * z, a[2] * x + b[2] * y + c[2] * z];
}
