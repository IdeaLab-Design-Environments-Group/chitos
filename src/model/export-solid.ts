import { TILE_THICK } from "./cable-geometry.js";
import type { Design } from "./design.js";
import { splitIntoCells, toGrid } from "./export-cells.js";
import { drillings, type Drilling } from "./export-drill.js";
import { housingSeats, type Seat } from "./export-seats.js";
import { insetPolygon, sideGaps } from "./net-outlines.js";
import type { NetScene } from "./net-scene.js";
import type { Vec2, Vec3 } from "./route-result.js";

export type Triangle = readonly [Vec3, Vec3, Vec3];

const HOLE_SIDES = 32;
const STL_HEADER = 80;

/** Sides touch the circle from outside, so the hole is never too tight */
function roundHole({ pos: [x, y], diameter }: Drilling): Vec2[] {
  const r = diameter / 2 / Math.cos(Math.PI / HOLE_SIDES);
  return Array.from({ length: HOLE_SIDES }, (_, i): Vec2 => {
    const a = (2 * Math.PI * i) / HOLE_SIDES;
    return [x + r * Math.cos(a), y + r * Math.sin(a)];
  });
}

/** Where the solid ends below each patch, or null where there is none */
type Floor = ((p: Vec2) => number) | null;

/** A plate with everything upright: holes go right through and blocks hang from its underside */
function plateSolid(outline: readonly Vec2[], holes: readonly (readonly Vec2[])[], seats: readonly Seat[]): Triangle[] {
  const outlines = [outline, ...holes, ...seats.map((s) => s.outline), ...seats.flatMap((s) => (s.gap ? [s.gap] : []))];
  const { cells, edges } = splitIntoCells(outlines);
  const gapAt = seats.map((s, i) => (s.gap ? 1 + holes.length + seats.length + seats.slice(0, i).filter((o) => o.gap).length : -1));
  const floors = cells.map(({ inside }): Floor => {
    if (!inside[0] || inside.slice(1, 1 + holes.length).some(Boolean)) return null;
    const seat = seats.find((_, i) => inside[1 + holes.length + i] && !inside[gapAt[i]!]);
    return seat ? (p) => toGrid(seat.floor(p)) : () => 0;
  });
  const floorOf = (cell: number | null): Floor => (cell === null ? null : floors[cell]!);

  const caps = cells.flatMap(({ triangles }, i) => {
    const floor = floors[i]!;
    if (!floor) return [];
    return triangles.flatMap(([a, b, c]): Triangle[] => [
      [[...a, TILE_THICK], [...b, TILE_THICK], [...c, TILE_THICK]],
      [[...a, floor(a)], [...c, floor(c)], [...b, floor(b)]],
    ]);
  });

  // heights where some patch ends at a corner; a wall there has to stop at each of them
  const levels = new Map<string, Set<number>>();
  for (const { a, b, left, right } of edges) for (const p of [a, b]) for (const cell of [left, right]) {
    const floor = floorOf(cell);
    if (floor) levels.set(p.join(), (levels.get(p.join()) ?? new Set([TILE_THICK])).add(floor(p)));
  }
  const post = (p: Vec2, from: number, to: number): Vec3[] =>
    [...levels.get(p.join())!].filter((z) => z >= from && z <= to).sort((x, y) => x - y).map((z) => [...p, z]);
  const wall = (a: Vec2, b: Vec2, solid: Floor, beside: Floor): Triangle[] => {
    if (!solid) return [];
    const end = (p: Vec2): number => (beside ? beside(p) : TILE_THICK);
    return stitch(post(a, solid(a), end(a)), post(b, solid(b), end(b)));
  };
  const walls = edges.flatMap(({ a, b, left, right }) =>
    [...wall(a, b, floorOf(left), floorOf(right)), ...wall(b, a, floorOf(right), floorOf(left))]);
  return [...caps, ...walls];
}

/** Joins two upright rows of points, both from the bottom up */
function stitch(a: readonly Vec3[], b: readonly Vec3[]): Triangle[] {
  if (a.length === 0 || b.length === 0) return [];
  const out: Triangle[] = [];
  let [i, j] = [0, 0];
  while (i < a.length - 1 || j < b.length - 1) {
    const upB = j < b.length - 1 && (i === a.length - 1 || b[j + 1]![2] <= a[i + 1]![2]);
    out.push(upB ? [a[i]!, b[j]!, b[j + 1]!] : [a[i]!, b[j]!, a[i + 1]!]);
    if (upB) j++;
    else i++;
  }
  return out;
}

/** Each tile as a closed solid in flat-net coordinates, z up from its inner side */
export function tileSolids(scene: NetScene): Triangle[][] {
  const holes = drillings(scene);
  const seats = housingSeats(scene);
  return scene.faces.map((tile) => plateSolid(
    insetPolygon(tile.flat, sideGaps(tile, scene.joints)),
    holes.filter((h) => h.face === tile.id).map(roundHole),
    seats.filter((s) => s.face === tile.id),
  ));
}

/** Binary STL in mm, turned over so that the outer faces lie on the print bed and the blocks stand up */
export function tilesStl({ design, scene }: { design: Pick<Design, "name">; scene: NetScene }): Uint8Array {
  const triangles = tileSolids(scene).flat();
  const bytes = new Uint8Array(STL_HEADER + 4 + 50 * triangles.length);
  bytes.set(new TextEncoder().encode(`chitos tiles, mm, outer faces down: ${design.name}`).slice(0, STL_HEADER));
  const view = new DataView(bytes.buffer);
  view.setUint32(STL_HEADER, triangles.length, true);
  triangles.forEach((triangle, i) => {
    const corners = triangle.map(([x, y, z]): Vec3 => [x, 0 - y, TILE_THICK - z]) as unknown as Triangle;
    [normal(corners), ...corners].flat().forEach((v, k) => view.setFloat32(STL_HEADER + 4 + 50 * i + 4 * k, v, true));
  });
  return bytes;
}

function normal([a, b, c]: Triangle): Vec3 {
  const [u, v] = [b, c].map((p) => [p[0] - a[0], p[1] - a[1], p[2] - a[2]]) as [number[], number[]];
  const n = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!] as const;
  const length = Math.hypot(...n);
  return [n[0] / length, n[1] / length, n[2] / length];
}
