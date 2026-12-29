import { cableSizes } from "../threading/cable-geometry.js";
import { drillings } from "./export-drill.js";
import { housingFootprints } from "./export-seats.js";
import { courtyard } from "./net-outlines.js";
import type { NetScene } from "../design/net-scene.js";
import type { Tile, Vec2 } from "../schema/route-result.js";

/** Share of its size by which kiri shrinks a printed tile towards its middle */
const TILE_INSET_FRAC = 0.16;
/** Tile kept between a hinge gap and whatever sits beside it */
const RIM = 0.8;
/** A shallower gap is not worth drawing */
const LEAST_DEPTH = 0.2;

/** Something convex on a tile, reaching `radius` beyond its outline */
interface Obstacle {
  face: number;
  outline: readonly Vec2[];
  radius: number;
}

function obstacles(scene: NetScene): Obstacle[] {
  const { result, components } = scene;
  const segments = result?.nets.flatMap((n) => n.segments).filter((s) => s.kind === "run" || s.kind === "pad") ?? [];
  return [
    ...components.map((part) => ({ face: part.face, outline: courtyard(part), radius: 0 })),
    ...components.flatMap(({ face, cell }) => (cell ? [{ face, outline: [cell.pos], radius: cell.radius }] : [])),
    ...housingFootprints(scene).map(({ face, outline }) => ({ face, outline, radius: 0 })),
    ...drillings(scene).map(({ face, pos, diameter }) => ({ face, outline: [pos], radius: diameter / 2 })),
    ...segments.map(({ a, b }) => ({ face: a.face, outline: [a.pos, b.pos], radius: cableSizes(result!.params).wireRadius })),
  ];
}

/** How far kiri's 3D-printed tiles draw back from the middle of a hinge, from the triangle at that side */
export function hingeGapDepth(flat: readonly Vec2[], side: number): number {
  const n = flat.length;
  const [a, b] = [flat[side]!, flat[(side + 1) % n]!];
  const size = (c: Vec2): number => {
    const twiceArea = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
    return twiceArea / (Math.hypot(b[0] - a[0], b[1] - a[1]) + Math.hypot(c[0] - b[0], c[1] - b[1]) + Math.hypot(a[0] - c[0], a[1] - c[1]));
  };
  return 2 * TILE_INSET_FRAC * Math.max(size(flat[(side + 2) % n]!), size(flat[(side + n - 1) % n]!));
}

/** The point the side p-q draws back to, or null where something leaves no room for a gap */
function drawnBack([p, q]: readonly [Vec2, Vec2], { flat }: Tile, side: number, gap: number, beside: readonly Obstacle[]): Vec2 | null {
  const [a, b] = [flat[side]!, flat[(side + 1) % flat.length]!];
  const length = Math.hypot(q[0] - p[0], q[1] - p[1]);
  const along: Vec2 = [(q[0] - p[0]) / length, (q[1] - p[1]) / length];
  const turn = Math.sign(along[0] * (p[1] - a[1]) - along[1] * (p[0] - a[0]));
  const inward: Vec2 = [-along[1] * turn, along[0] * turn];
  const local = ([x, y]: Vec2): Vec2 => [
    (x - p[0]) * along[0] + (y - p[1]) * along[1],
    (x - p[0]) * inward[0] + (y - p[1]) * inward[1],
  ];
  const [middle] = local([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
  // the gap's depth at x as a share of its depth in the middle
  const share = (x: number): number => Math.min(x / middle, (length - x) / (length - middle));
  let depth = hingeGapDepth(flat, side) - gap;
  for (const { outline, radius } of beside) {
    const points = outline.map(local);
    const crossings = points.flatMap(([x, y], i): Vec2[] => {
      const [u, v] = points[(i + 1) % points.length]!;
      return (x < middle) === (u < middle) ? [] : [[middle, y + ((middle - x) / (u - x)) * (v - y)]];
    });
    for (const [x, y] of [...points, ...crossings]) if (share(x) > 0) depth = Math.min(depth, (y - radius - RIM) / share(x));
  }
  if (depth < LEAST_DEPTH) return null;
  return [p[0] + along[0] * middle + inward[0] * depth, p[1] + along[1] * middle + inward[1] * depth];
}

/** The tiles as kiri's 3D-printed view shows them: a gap opens along each hinge, as deep as what sits there allows */
export function printedTiles(scene: NetScene): Vec2[][] {
  const all = obstacles(scene);
  return scene.faces.map((tile) => {
    const { plate, sides } = tile;
    const beside = all.filter((o) => o.face === tile.id);
    return plate.flatMap((p, k) => {
      const back = sides[k]!.kind === "hinge" ? drawnBack([p, plate[(k + 1) % plate.length]!], tile, k, sides[k]!.gap, beside) : null;
      return back ? [p, back] : [p];
    });
  });
}
