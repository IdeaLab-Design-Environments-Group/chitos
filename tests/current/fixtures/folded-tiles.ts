import { readFileSync } from "node:fs";
import type { PatternTile } from "../../../src/model/design.js";
import type { Tile, Vec3 } from "../../../src/model/route-result.js";

/** Folded surfaces as the core returns them for example models and made-up solids */
export const SURFACES = JSON.parse(readFileSync(new URL("./surfaces.json", import.meta.url), "utf8")) as Record<string, PatternTile[]>;

const minus = (p: Vec3, q: Vec3): Vec3 => [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (v: Vec3): Vec3 => { const l = Math.hypot(...v); return [v[0] / l, v[1] / l, v[2] / l]; };

/** Tiles of a pattern with their poses, without hinges and seams */
export function tilesOf(pattern: readonly PatternTile[]): Tile[] {
  return pattern.map(({ flat, folded }, id) => {
    const [a, b] = [flat[0]!, flat[1]!];
    const [origin, second] = [folded[0]!, folded[1]!];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const [ux, uy] = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
    const along = unit(minus(second, origin));
    const turns = folded.map((p, i) => cross(minus(p, origin), minus(folded[(i + 1) % folded.length]!, origin)));
    const up = unit([0, 1, 2].map((k) => turns.reduce((sum, n) => sum + n[k]!, 0)) as unknown as Vec3);
    const left = cross(up, along);
    const rotation = [0, 1, 2].map((k) => [ux * along[k]! - uy * left[k]!, uy * along[k]! + ux * left[k]!, up[k]!]) as unknown as Tile["rotation"];
    const offset = [0, 1, 2].map((k) => origin[k]! - rotation[k]![0] * a[0] - rotation[k]![1] * a[1]) as unknown as Vec3;
    return { id, flat, folded, rotation, offset } as unknown as Tile;
  });
}
