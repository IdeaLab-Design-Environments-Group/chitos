/** What the C++ router returns, see schema/result.schema.json and schema/tiles.schema.json. mm and rad. */

export type Vec2 = readonly [number, number];
export type Vec3 = readonly [number, number, number];
export type Mat3 = readonly [Vec3, Vec3, Vec3];
export type Side = "top" | "bottom";

/** A point on one tile, in flat-net coordinates */
export interface Anchor {
  face: number;
  pos: Vec2;
}

export interface TileHinge {
  side: number;
  a: Vec2;
  b: Vec2;
  foldAngle: number;
}

export interface TileSide {
  kind: "hinge" | "seam" | "boundary";
  /** -1 on a boundary side */
  partnerFace: number;
  partnerSide: number;
  /** From this side to the printed tile */
  gap: number;
}

/** Folded pose is rotation * [x, y, 0] + offset */
export interface Tile {
  id: number;
  sheet: number;
  /** -1 for a sheet's root */
  parent: number;
  flat: readonly Vec2[];
  /** The printed tile: `flat` with every side moved in by its gap, corner by corner */
  plate: readonly Vec2[];
  folded: readonly Vec3[];
  rotation: Mat3;
  offset: Vec3;
  sides: readonly TileSide[];
  hinge: TileHinge | null;
}

export interface Joint {
  id: number;
  /** Such as seam 2 or hinge 1, as in the threading steps */
  name: string;
  faceA: number;
  sideA: number;
  faceB: number;
  sideB: number;
  hinge: boolean;
  length: number;
  dihedral: number;
  /** Largest connector that fits, 0 if none does */
  maxPins: number;
}

export interface TileSet {
  version: 1;
  faces: readonly Tile[];
  joints: readonly Joint[];
  notes: readonly string[];
}

export interface Hole {
  id: number;
  face: number;
  pos: Vec2;
  net: string | null;
  /** The cable goes through, not just over it */
  through: boolean;
}

export interface PogoPair {
  id: number;
  joint: number;
  connector: number;
  index: number;
  /** Hole for the male solder tail: below where it leaves the back of the housing, or beyond a housing that would cover it */
  pin: Anchor;
  pad: Anchor;
  pos3d: Vec3;
  base3d: Vec3;
  /** Height of the tail's exit above the pin's tile */
  riser: number;
  axisAngle: number;
  net: string | null;
}

export interface Housing {
  face: number;
  /** Centre of what it covers of its tile; a leaning housing's pins are off it */
  pos: Vec2;
  dir: Vec2;
}

export interface PogoConnector {
  id: number;
  joint: number;
  pins: number;
  male: Housing;
  female: Housing;
  length: number;
  width: number;
  femaleLength: number;
  femaleWidth: number;
  maleHeight: number;
  femaleHeight: number;
  magnetDiameter: number;
  magnetOffset: number;
  /** Pad tile to mating face */
  standoff: number;
  pairs: readonly number[];
  pinNets: readonly (string | null)[];
  used: boolean;
}

export interface ComponentPad {
  name: string;
  net: string | null;
  pos: Vec2;
  size: Vec2;
  round: boolean;
  /** Side a cable is soldered from */
  side: Side;
}

export interface RoutedComponent {
  id: string;
  footprint: string;
  face: number;
  pos: Vec2;
  /** Footprint x direction on the tile */
  axis: Vec2;
  /** Extent along and across the axis */
  body: Vec2;
  /** Centre of body, off pos for many connectors and modules */
  bodyCentre: Vec2;
  /** Coin cell the part holds */
  cell?: { pos: Vec2; radius: number };
  pads: readonly ComponentPad[];
}

export interface CableSegment {
  kind: "run" | "through" | "pogo" | "pad";
  side: Side | null;
  a: Anchor;
  b: Anchor;
}

export interface RoutedNet {
  name: string;
  length: number;
  holePaths: readonly (readonly number[])[];
  segments: readonly CableSegment[];
}

export interface ThreadStep {
  action: "solder" | "lay" | "pass" | "end";
  label: string;
  at: Anchor;
  side: Side | null;
  length: number;
}

export interface ThreadCable {
  length: number;
  steps: readonly ThreadStep[];
}

export interface NetThreading {
  net: string;
  cables: readonly ThreadCable[];
}

export interface Verification {
  ok: boolean;
  nets: readonly { name: string; terminals: number; reached: number; connected: boolean }[];
  shorts: readonly string[];
  messages: readonly string[];
}

export interface RouteResult {
  version: 2;
  params: Readonly<Record<string, number | readonly number[]>>;
  faces: readonly Tile[];
  joints: readonly Joint[];
  holes: readonly Hole[];
  pogoPairs: readonly PogoPair[];
  pogoConnectors: readonly PogoConnector[];
  components: readonly RoutedComponent[];
  nets: readonly RoutedNet[];
  threading: readonly NetThreading[];
  verification: Verification;
  stats: { seconds: number; gap: number | null; objective: number; notes: readonly string[] };
}
