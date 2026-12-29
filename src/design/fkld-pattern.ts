/** The tiles of a pattern as FOLD vertices, edges and faces, and back */
import type { PatternTile } from "../schema/design.js";
import type { Tile, Vec2, Vec3 } from "../schema/route-result.js";

export interface FoldFrame {
  frame_classes?: readonly string[];
  vertices_coords?: readonly (readonly number[])[];
  [key: string]: unknown;
}

/** The FOLD keys read here. FKLD adds keys that start with fkld: */
export interface FoldFile extends FoldFrame {
  file_title?: string;
  edges_vertices?: readonly (readonly [number, number])[];
  edges_assignment?: readonly string[];
  faces_vertices?: readonly (readonly number[])[];
  file_frames?: readonly FoldFrame[];
}

export interface TileSideRef {
  tile: number;
  side: number;
}

/** mm. Corners this near in both poses are one vertex */
const SAME = 1e-3;
/** Share of a side by which a corner on a straight line may be off it */
const STRAIGHT = 1e-4;

const edgeKey = (a: number, b: number): string => (a < b ? `${a} ${b}` : `${b} ${a}`);
const near = (a: readonly number[], b: readonly number[], by: number): boolean => a.every((v, i) => Math.abs(v - b[i]!) <= by);

/** `faces` are the tiles joined from the pattern. Mountains fold away from the viewer and have negative angles, as in FOLD. */
export function foldPattern(pattern: readonly PatternTile[], faces: readonly Tile[]): FoldFile {
  const flat: Vec2[] = [];
  const folded: Vec3[] = [];
  const vertexOf = (p: Vec2, q: Vec3): number => {
    const known = flat.findIndex((v, i) => near(v, p, SAME) && near(folded[i]!, q, SAME));
    return known >= 0 ? known : (folded.push(q), flat.push(p) - 1);
  };
  const rings = pattern.map((t) => t.flat.map((p, k) => vertexOf(p, t.folded[k]!)));

  const edges = new Map<string, { ends: [number, number]; assignment: string; angle: number | null; cut: string | null }>();
  rings.forEach((ring, i) => ring.forEach((a, k) => {
    const b = ring[(k + 1) % ring.length]!;
    if (edges.has(edgeKey(a, b))) return;
    const { kind, partnerFace } = faces[i]!.sides[k]!;
    const angle = kind === "hinge" ? foldAngle(faces, i, partnerFace) : null;
    const assignment = angle === null ? (kind === "seam" ? "C" : "B") : angle === 0 ? "F" : angle < 0 ? "M" : "V";
    edges.set(edgeKey(a, b), { ends: [a, b], assignment, angle, cut: kind === "seam" ? "seam" : null });
  }));
  const list = [...edges.values()];
  return {
    frame_classes: ["creasePattern"],
    frame_attributes: ["2D"],
    frame_unit: "mm",
    vertices_coords: flat,
    edges_vertices: list.map((e) => e.ends),
    edges_assignment: list.map((e) => e.assignment),
    edges_foldAngle: list.map((e) => e.angle),
    faces_vertices: rings,
    "fkld:edges_cutType": list.map((e) => e.cut),
    file_frames: [{ frame_classes: ["foldedForm"], frame_attributes: ["3D"], frame_unit: "mm", frame_parent: 0, frame_inherit: true, vertices_coords: folded }],
  };
}

/** Degrees between two tiles on one hinge */
function foldAngle(faces: readonly Tile[], a: number, b: number): number {
  const [parent, child] = faces[b]!.parent === a ? [faces[a]!, faces[b]!] : [faces[b]!, faces[a]!];
  const degrees = Math.abs((child.hinge!.foldAngle * 180) / Math.PI);
  if (degrees < 1e-6) return 0;
  const outward = child.folded.reduce((sum, p) => sum + p.reduce((s, v, i) => s + (v - parent.offset[i]!) * parent.rotation[i]![2], 0), 0);
  return outward < 0 ? -degrees : degrees;
}

export function edgeOfSide({ edges_vertices = [], faces_vertices = [] }: FoldFile, { tile, side }: TileSideRef): number {
  const ring = faces_vertices[tile]!;
  const key = edgeKey(ring[side]!, ring[(side + 1) % ring.length]!);
  return edges_vertices.findIndex(([a, b]) => edgeKey(a, b) === key);
}

/** The first tile on an edge, or null if it is on none */
export function sideOfEdge({ edges_vertices = [], faces_vertices = [] }: FoldFile, edge: number): TileSideRef | null {
  const key = edgeKey(...edges_vertices[edge]!);
  for (const [tile, ring] of faces_vertices.entries()) {
    const side = ring.findIndex((a, k) => edgeKey(a, ring[(k + 1) % ring.length]!) === key);
    if (side >= 0) return { tile, side };
  }
  return null;
}

/** Each face as a tile. `folded` has a place for every vertex. */
export function tilesOfFaces(rings: readonly (readonly number[])[], flat: readonly (readonly number[])[], folded: readonly (readonly number[])[]): PatternTile[] {
  return rings.map((ring) => ({
    flat: ring.map((v): Vec2 => [flat[v]![0]!, flat[v]![1]!]),
    folded: ring.map((v): Vec3 => [folded[v]![0]!, folded[v]![1]!, folded[v]![2]!]),
  }));
}

/** The faces of a file joined where only flat ("F") edges part them, as triangulated files have them */
export function facesWithoutFlatEdges({ edges_vertices = [], edges_assignment = [], faces_vertices = [] }: FoldFile): readonly (readonly number[])[] {
  const flatEdges = new Set(edges_vertices.filter((_, i) => edges_assignment[i] === "F").map(([a, b]) => edgeKey(a, b)));
  const group = faces_vertices.map((_, i) => i);
  const find = (i: number): number => (group[i] === i ? i : (group[i] = find(group[i]!)));
  const seen = new Map<string, number>();
  faces_vertices.forEach((ring, i) => ring.forEach((a, k) => {
    const key = edgeKey(a, ring[(k + 1) % ring.length]!);
    if (!flatEdges.has(key)) return;
    const other = seen.get(key);
    if (other === undefined) seen.set(key, i);
    else group[find(i)] = find(other);
  }));
  const members = new Map<number, (readonly number[])[]>();
  faces_vertices.forEach((ring, i) => members.set(find(i), [...(members.get(find(i)) ?? []), ring]));
  return [...members.values()].flatMap((rings) => {
    const outline = rings.length === 1 ? null : outlineOf(rings);
    return outline ? [outline] : rings;
  });
}

/** The one ring round some faces, or null if they have a hole or touch themselves */
function outlineOf(rings: readonly (readonly number[])[]): number[] | null {
  const sides = rings.flatMap((ring) => ring.map((a, k) => [a, ring[(k + 1) % ring.length]!] as const));
  const inside = new Set(sides.map(([a, b]) => `${a} ${b}`));
  const rim = sides.filter(([a, b]) => !inside.has(`${b} ${a}`));
  const next = new Map(rim);
  if (next.size !== rim.length || rim.length < 3) return null;
  const start = rim[0]![0];
  const out = [start];
  for (let v = next.get(start); v !== start; v = next.get(v)) {
    if (v === undefined || out.length > rim.length) return null;
    out.push(v);
  }
  return out.length === rim.length ? out : null;
}

/** Leaves out corners on straight lines, unless another tile that meets there has a real corner */
export function withoutStraightCorners(pattern: readonly PatternTile[]): PatternTile[] {
  const isStraight = (ring: readonly Vec2[], k: number): boolean => {
    const [a, b, c] = [ring[(k + ring.length - 1) % ring.length]!, ring[k]!, ring[(k + 1) % ring.length]!];
    const [ux, uy, vx, vy] = [b[0] - a[0], b[1] - a[1], c[0] - b[0], c[1] - b[1]];
    const size = Math.hypot(ux, uy) * Math.hypot(vx, vy);
    return Math.abs(ux * vy - uy * vx) <= STRAIGHT * size && ux * vx + uy * vy > 0;
  };
  const real = pattern.flatMap((t) => t.folded.filter((_, k) => !isStraight(t.flat, k)));
  return pattern.map((t) => {
    const stays = t.folded.map((p, k) => !isStraight(t.flat, k) || real.some((q) => near(p, q, SAME)));
    return { flat: t.flat.filter((_, k) => stays[k]), folded: t.folded.filter((_, k) => stays[k]) };
  });
}

/** Resizes a pattern so that its longest side is `mm` */
export function withLongestSide(pattern: readonly PatternTile[], mm: number): PatternTile[] {
  const longest = Math.max(...pattern.flatMap(({ flat }) => flat.map(([x, y], k) => Math.hypot(flat[(k + 1) % flat.length]![0] - x, flat[(k + 1) % flat.length]![1] - y))));
  const by = mm / longest;
  return pattern.map(({ flat, folded }) => ({
    flat: flat.map(([x, y]): Vec2 => [x * by, y * by]),
    folded: folded.map(([x, y, z]): Vec3 => [x * by, y * by, z * by]),
  }));
}
