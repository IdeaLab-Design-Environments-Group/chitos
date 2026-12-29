import { applyPose, flatPoint } from "../geometry/fold-pose.js";
import { offsetBy } from "../geometry/outline.js";
import { stadium } from "./net-outlines.js";
import type { NetScene } from "../design/net-scene.js";
import { usedConnectors } from "./export-drill.js";
import type { PogoConnector, Tile, Vec2, Vec3 } from "../schema/route-result.js";

/** A printed block on a tile's inner side that a housing is glued to */
export interface Seat {
  face: number;
  outline: readonly Vec2[];
  /** Kept free for the solder tails and their cables, empty if they pass beside the block */
  gap: readonly Vec2[];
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

const minus = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const flat = ([x, y]: Vec3): Vec2 => [x, y];

/** Takes a point z above the female's tile, where both halves are laid out as they mate, onto the male's */
const ontoMale = (faces: readonly Tile[], { male, female }: PogoConnector) => (p: Vec2, z: number): Vec3 =>
  flatPoint(faces[male.face]!, applyPose(faces[female.face]!, p, z));

/** Heights of the male housing's front and back above the female's tile */
const maleEnds = ({ standoff, maleHeight }: PogoConnector): [number, number] => [-standoff, -standoff - maleHeight];

function connectorSeats({ faces }: NetScene, c: PogoConnector, pads: readonly Vec2[]): Seat[] {
  const { female: { face, pos, dir } } = c;
  const at = (u: number, v: number): Vec2 => offsetBy(pos, dir, u, v);
  // half the length along the housing that its tails need
  const reach = Math.max(...c.pairs.map((id) => Math.abs((pads[id]![0] - pos[0]) * dir[0] + (pads[id]![1] - pos[1]) * dir[1]))) + TAIL_ROOM;
  const tailGap = (v: number): Vec2[] => [at(-reach, -v), at(reach, -v), at(reach, v), at(-reach, v)];
  const seats: Seat[] = [];

  const height = c.femaleHeight - c.standoff;
  if (height < -SQUARE) {
    seats.push({ face, outline: stadium(pos, dir, c.femaleLength, c.femaleWidth), gap: tailGap(c.femaleWidth), floor: () => height });
  }

  const onMale = ontoMale(faces, c);
  const [front, back] = maleEnds(c);
  const [mouth, tail] = [onMale(pos, front), onMale(pos, back)];
  const axis = minus(tail, mouth);
  const lean = axis[2] / c.maleHeight;
  if (lean > SQUARE) {
    // the back faces the tile
    const raised = (outline: readonly Vec2[]): Vec2[] => outline.map((p) => flat(onMale(p, back)));
    seats.push({
      face: c.male.face, outline: raised(stadium(pos, dir, c.length, c.width)), gap: raised(tailGap(c.width)), floor: plane(tail, axis),
    });
  } else if (lean < -SQUARE) {
    // one long side faces the tile
    const half = c.width / 2;
    const facing = onMale(at(0, half), front)[2] > onMale(at(0, -half), front)[2] ? half : -half;
    const u = (c.length - c.width) / 2;
    const side = onMale(at(0, facing), front);
    const below = ([[-u, front], [-u, back], [u, back], [u, front]] as const).map(([along, z]) => flat(onMale(at(along, facing), z)));
    // the tails come through the tile beyond the block
    seats.push({ face: c.male.face, outline: below, gap: [], floor: plane(side, minus(side, mouth)) });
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
  const onMale = ontoMale(faces, c);
  const rim = stadium(pos, dir, c.length, c.width);
  return [
    { connector: c, half: "male", face: male.face, outline: hull(maleEnds(c).flatMap((z) => rim.map((p) => flat(onMale(p, z))))) },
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
