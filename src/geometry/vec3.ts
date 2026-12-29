/** Dependency-free 3D vector math, kept out of three.js so it runs in plain Node. */

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export function sub(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

export function scale(a: Vec3, k: number): Vec3 {
  return { x: a.x * k, y: a.y * k, z: a.z * k };
}

/** The point a share t of the way from a to b */
export function lerp(a: Vec3, b: Vec3, t: number): Vec3 {
  return { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y), z: a.z + t * (b.z - a.z) };
}

export function dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function cross(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

/** Math.hypot as V8 rounds it, many times faster. The last bit tells cuts of equal length apart. */
export function hypot(x: number, y: number, z?: number): number {
  const most = Math.max(Math.abs(x), Math.abs(y), Math.abs(z ?? 0));
  if (!(most > 0)) return most;
  const xx = (x / most) * (x / most);
  const yy = (y / most) * (y / most);
  const sum = xx + yy;
  if (z === undefined) return Math.sqrt(sum) * most;
  return Math.sqrt(sum + ((z / most) * (z / most) - (sum - xx - yy))) * most;
}

export function length(a: Vec3): number {
  return hypot(a.x, a.y, a.z);
}

export function distance(a: Vec3, b: Vec3): number {
  return hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

/** Unit vector. A zero vector comes back unchanged, so guard near-zero lengths */
export function normalize(a: Vec3): Vec3 {
  const len = length(a);
  return len < 1e-12 ? { x: 0, y: 0, z: 0 } : scale(a, 1 / len);
}
