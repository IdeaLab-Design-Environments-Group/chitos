import { applyPose } from "../geometry/fold-pose.js";
import { stadium } from "./net-outlines.js";
import type { NetScene } from "../design/net-scene.js";
import { usedConnectors } from "./export-drill.js";
import type { PogoConnector, Tile, Vec2, Vec3 } from "../schema/route-result.js";

/** A printed block on a tile's inner side that a housing is glued to */
export interface Seat {
  face: number;
  outline: readonly Vec2[];
  /** Kept free for the solder tails and their cables */
  gap: readonly Vec2[] | null;
  /** Height of the block's end over a point, below zero */
  floor(p: Vec2): number;
}

/** Cosine below which a housing counts as square to its tile, as in the 3D view */
const SQUARE = 0.02;
/** From the outer tails to the block on each side */
const TAIL_ROOM = 1.5;

/** The block's end is the plane through `at` square to `normal` */
function plane(at: Vec3, normal: Vec3): (p: Vec2) => number {
  return ([x, y]) => Math.min(0, at[2] - (normal[0] * (x - at[0]) + normal[1] * (y - at[1])) / normal[2]);
}

function ontoTile({ rotation: r, offset: o }: Tile, p: Vec3): Vec3 {
  const d = [p[0] - o[0], p[1] - o[1], p[2] - o[2]] as const;
  const row = (k: 0 | 1 | 2): number => r[0][k] * d[0] + r[1][k] * d[1] + r[2][k] * d[2];
  return [row(0), row(1), row(2)];
}

/** Half the length along the housing that its tails need */
function tailReach({ female: { pos, dir }, pairs }: PogoConnector, pads: readonly Vec2[]): number {
  const along = pairs.map((id) => Math.abs((pads[id]![0] - pos[0]) * dir[0] + (pads[id]![1] - pos[1]) * dir[1]));
  return Math.max(...along) + TAIL_ROOM;
}

/** Both halves are laid out in the female's tile, where they mate */
function connectorSeats({ faces }: NetScene, c: PogoConnector, pads: readonly Vec2[]): Seat[] {
  const { female: { face, pos, dir } } = c;
  const across: Vec2 = [-dir[1], dir[0]];
  const at = (u: number, v: number): Vec2 => [pos[0] + dir[0] * u + across[0] * v, pos[1] + dir[1] * u + across[1] * v];
  const box = (u: number, v: number): Vec2[] => [at(-u, -v), at(u, -v), at(u, v), at(-u, v)];
  const reach = tailReach(c, pads);
  const seats: Seat[] = [];

  const height = c.femaleHeight - c.standoff;
  if (height < -SQUARE) {
    seats.push({ face, outline: stadium(pos, dir, c.femaleLength, c.femaleWidth), gap: box(reach, c.femaleWidth), floor: () => height });
  }

  const onMale = (p: Vec2, z: number): Vec3 => ontoTile(faces[c.male.face]!, applyPose(faces[face]!, p, z));
  const flat = ([x, y]: Vec3): Vec2 => [x, y];
  const [front, back] = [-c.standoff, -c.standoff - c.maleHeight];
  const [mouth, tail] = [onMale(pos, front), onMale(pos, back)];
  const axis: Vec3 = [tail[0] - mouth[0], tail[1] - mouth[1], tail[2] - mouth[2]];
  const lean = axis[2] / c.maleHeight;
  if (lean > SQUARE) {
    // the back faces the tile
    const raised = (outline: readonly Vec2[]): Vec2[] => outline.map((p) => flat(onMale(p, back)));
    seats.push({
      face: c.male.face, outline: raised(stadium(pos, dir, c.length, c.width)), gap: raised(box(reach, c.width)), floor: plane(tail, axis),
    });
  } else if (lean < -SQUARE) {
    // one long side faces the tile
    const half = c.width / 2;
    const facing = onMale(at(0, half), front)[2] > onMale(at(0, -half), front)[2] ? half : -half;
    const u = (c.length - c.width) / 2;
    const side = onMale(at(0, facing), front);
    const below = [at(-u, facing), at(u, facing)].flatMap((p, i) => (i === 0 ? [front, back] : [back, front]).map((z) => flat(onMale(p, z))));
    // the tails come through the tile beyond the block
    seats.push({ face: c.male.face, outline: below, gap: null, floor: plane(side, [side[0] - mouth[0], side[1] - mouth[1], side[2] - mouth[2]]) });
  }
  return seats;
}

export interface HousingFootprint {
  connector: PogoConnector;
  half: "male" | "female";
  face: number;
  outline: readonly Vec2[];
}

/** What a connector's housings cover of their own tiles, the male first */
export function connectorFootprints(faces: readonly Tile[], c: PogoConnector): HousingFootprint[] {
  const { female: { face, pos, dir }, male } = c;
  const rim = stadium(pos, dir, c.length, c.width);
  const ends = [-c.standoff, -c.standoff - c.maleHeight].flatMap((z) =>
    rim.map((p): Vec2 => {
      const [x, y] = ontoTile(faces[male.face]!, applyPose(faces[face]!, p, z));
      return [x, y];
    }));
  return [
    { connector: c, half: "male", face: male.face, outline: hull(ends) },
    { connector: c, half: "female", face, outline: stadium(pos, dir, c.femaleLength, c.femaleWidth) },
  ];
}

export function housingFootprints(scene: NetScene): HousingFootprint[] {
  return usedConnectors(scene).flatMap((c) => connectorFootprints(scene.faces, c));
}

/** Smallest convex outline round the points */
function hull(points: readonly Vec2[]): Vec2[] {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const chain = (row: readonly Vec2[]): Vec2[] => {
    const out: Vec2[] = [];
    for (const p of row) {
      for (let [a, b] = out.slice(-2); a && b && (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) <= 1e-9; [a, b] = out.slice(-2)) out.pop();
      out.push(p);
    }
    return out.slice(0, -1);
  };
  return [...chain(sorted), ...chain(sorted.reverse())];
}

/** The risers and spacers the connectors in use stand on */
export function housingSeats(scene: NetScene): Seat[] {
  const pads = scene.result?.pogoPairs.map((p) => p.pad.pos) ?? [];
  return usedConnectors(scene).flatMap((c) => connectorSeats(scene, c, pads));
}
