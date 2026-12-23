/** A saved project, also the router's input. See schema/design.schema.json. mm and degrees. */
import type { Vec2, Vec3 } from "./route-result.js";

export interface PolyMesh {
  vertices: readonly Vec3[];
  faces: readonly (readonly number[])[];
}

export interface DesignPart {
  /** Unique, such as D1 or BT1 */
  id: string;
  /** fab library footprint name */
  footprint: string;
  tile: number;
  /** Flat-net coordinates */
  pos: Vec2;
  /** Degrees anticlockwise seen from the top side */
  rot: number;
}

export interface DesignNet {
  name: string;
  color: string;
}

/** One pad on one net. Every pad with that name in the footprint is on it. */
export interface DesignPad {
  part: string;
  pad: string;
  net: string;
}

/** One tile of the pattern: the same corners flat and folded, in mm */
export interface PatternTile {
  flat: readonly Vec2[];
  folded: readonly Vec3[];
}

export interface Design {
  version: 1;
  name: string;
  mesh: PolyMesh;
  longestEdge: number;
  maxTiles: number;
  /** Cut and folded once from the mesh, then kept so part positions stay valid */
  pattern?: readonly PatternTile[];
  parts: readonly DesignPart[];
  nets: readonly DesignNet[];
  pads: readonly DesignPad[];
  /** Pins per connector for each joint. Null, or past the end: the fewest that carry every net the tiles share. */
  jointPins: readonly (number | null)[];
  params?: Readonly<Record<string, number>>;
}
