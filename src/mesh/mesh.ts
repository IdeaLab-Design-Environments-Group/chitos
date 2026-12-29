import { cross, distance, dot, length, sub, type Vec3 } from "../geometry/vec3.js";
import { PipelineError, type Triangle, type TriMesh } from "./types.js";

/** An edge and its faces: one at the boundary, else two */
export interface MeshEdge {
  /** The lower of its vertices */
  a: number;
  b: number;
  length: number;
  faces: number[];
}

/**
 * A mesh with its neighbourhoods. Corner k of face f has the number 3f + k,
 * and so has the side from there to the face's next corner.
 */
export interface Topology extends TriMesh {
  edges: MeshEdge[];
  /** Edge of each side */
  sideEdge: Int32Array;
  /** The other side of the edge of each side, −1 at the boundary */
  across: Int32Array;
  /** Edges at each vertex */
  vertexEdges: number[][];
  /** Corners at each vertex in order round it, from the boundary if it is on it. Each side joins its face to the one before. */
  fans: number[][];
  boundaryVertices: Set<number>;
}

export const faceOf = (corner: number): number => Math.floor(corner / 3);

/** The next corner of the same face */
export const nextCorner = (corner: number): number => (corner % 3 === 2 ? corner - 2 : corner + 1);

/** As `includes`, but several times faster in the loops over all faces */
export const hasCorner = (face: Triangle, v: number): boolean => face[0] === v || face[1] === v || face[2] === v;

/** For each side of the faces, the one that runs the other way between the same vertices, or −1 */
export function sidesAcross(faces: readonly Triangle[], vertexCount: number): Int32Array {
  const across = new Int32Array(3 * faces.length).fill(-1);
  const latest = new Int32Array(vertexCount).fill(-1);
  const earlier = new Int32Array(3 * faces.length);
  for (let f = 0; f < faces.length; f++) {
    for (let k = 0; k < 3; k++) {
      const side = 3 * f + k;
      const from = faces[f]![k]!;
      const to = faces[f]![(k + 1) % 3]!;
      for (let s = latest[to]!; s !== -1; s = earlier[s]!) {
        if (faces[faceOf(s)]![(s + 1) % 3] !== from) continue;
        across[s] = side;
        across[side] = s;
        break;
      }
      earlier[side] = latest[from]!;
      latest[from] = side;
    }
  }
  return across;
}

/** Faces that hang together over sides, breadth first from the lowest */
export function piecesAcross(across: ArrayLike<number>): number[][] {
  const seen = new Uint8Array(across.length / 3);
  const pieces: number[][] = [];
  for (let first = 0; first < seen.length; first++) {
    if (seen[first]) continue;
    seen[first] = 1;
    const piece = [first];
    for (const f of piece) {
      for (let side = 3 * f; side < 3 * f + 3; side++) {
        const other = across[side] === -1 ? f : faceOf(across[side]!);
        if (seen[other]) continue;
        seen[other] = 1;
        piece.push(other);
      }
    }
    pieces.push(piece);
  }
  return pieces;
}

/** Throws unless every vertex lies within the surface or on one stretch of its boundary. */
export function buildTopology({ vertices, faces }: TriMesh): Topology {
  const across = sidesAcross(faces, vertices.length);
  const edges: MeshEdge[] = [];
  const sideEdge = new Int32Array(across.length);
  const vertexEdges: number[][] = vertices.map(() => []);
  const cornersAt: number[][] = vertices.map(() => []);
  const boundaryVertices = new Set<number>();
  for (let side = 0; side < across.length; side++) {
    const from = faces[faceOf(side)]![side % 3]!;
    const to = faces[faceOf(side)]![(side + 1) % 3]!;
    cornersAt[from]!.push(side);
    const other = across[side]!;
    if (other !== -1 && other < side) {
      sideEdge[side] = sideEdge[other]!;
      edges[sideEdge[side]!]!.faces.push(faceOf(side));
      if (faces[faceOf(other)]!.every((v) => faces[faceOf(side)]!.includes(v))) throw new PipelineError("mesh", `faces ${faceOf(other)} and ${faceOf(side)} are the same`);
      continue;
    }
    sideEdge[side] = edges.length;
    vertexEdges[from]!.push(edges.length);
    vertexEdges[to]!.push(edges.length);
    edges.push({ a: Math.min(from, to), b: Math.max(from, to), length: distance(vertices[Math.max(from, to)]!, vertices[Math.min(from, to)]!), faces: [faceOf(side)] });
    if (other === -1) boundaryVertices.add(from).add(to);
  }
  const fans = cornersAt.map((corners, v) => {
    const starts = boundaryVertices.has(v) ? corners.filter((c) => across[c] === -1) : corners.slice(0, 1);
    const fan = starts.slice(0, 1);
    for (let c = fan[0] ?? -1; c !== -1;) {
      c = across[nextCorner(nextCorner(c))]!;
      if (c === -1 || fan.includes(c)) break;
      fan.push(c);
    }
    if (starts.length > 1 || fan.length !== corners.length) throw new PipelineError("mesh", `the faces round vertex ${v} are not one fan`);
    return fan;
  });
  return { vertices, faces, edges, sideEdge, across, vertexEdges, fans, boundaryVertices };
}

/** Edges inside one rigid tile, given the tile of each face */
export function innerEdges(topo: Topology, tileOf: readonly number[]): Set<number> {
  const inner = new Set<number>();
  topo.edges.forEach(({ faces: [f, g] }, e) => {
    if (g !== undefined && tileOf[f!] === tileOf[g]) inner.add(e);
  });
  return inner;
}

/** Angle at p between the ways to a and b (rad), exact for thin triangles too */
export function cornerAngle(p: Vec3, a: Vec3, b: Vec3): number {
  const [toA, toB] = [sub(a, p), sub(b, p)];
  return Math.atan2(length(cross(toA, toB)), dot(toA, toB));
}

/** Vertices round each hole, or the outside, of an open surface, lowest first */
export function boundaryLoops(topo: Topology): number[][] {
  const seen = new Set<number>();
  return [...topo.boundaryVertices].sort((a, b) => a - b).flatMap((first) => {
    if (seen.has(first)) return [];
    const loop: number[] = [];
    for (let v = first; !seen.has(v);) {
      seen.add(v);
      loop.push(v);
      const side = topo.fans[v]![0]!;
      v = topo.faces[faceOf(side)]![(side + 1) % 3]!;
    }
    return [loop.sort((a, b) => a - b)];
  });
}

/** Handles of a surface in one piece */
export function genusOf(topo: Topology): number {
  const euler = topo.vertices.length - topo.edges.length + topo.faces.length;
  return (2 - boundaryLoops(topo).length - euler) / 2;
}
