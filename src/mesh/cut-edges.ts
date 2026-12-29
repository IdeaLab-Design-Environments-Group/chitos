import { piecesAcross, type Topology } from "./mesh.js";
import type { Triangle, TriMesh } from "./types.js";

/** A mesh cut open: where cuts part the faces round a vertex, each part has a copy of it */
export interface CutMesh extends TriMesh {
  /** Vertex of the whole mesh that each is a copy of, −1 for one that a vent added */
  origVertex: number[];
  /** Face of the whole mesh that each is, or is a part of */
  origFace: number[];
  /** Vertices of the whole mesh at which a wedge was taken out */
  vents: number[];
}

/** 1 for each edge that is cut. Edges at the boundary are open already and are left out. */
export function cutFlags(topo: Topology, cuts: Iterable<number>): Uint8Array {
  const cut = new Uint8Array(topo.edges.length);
  for (const e of cuts) cut[e] = topo.edges[e]!.faces.length - 1;
  return cut;
}

export function cutAlongEdges({ vertices, faces, edges, fans, sideEdge }: Topology, cut: Uint8Array): CutMesh {
  const copyAt = new Int32Array(3 * faces.length);
  const origVertex: number[] = [];
  fans.forEach((fan, v) => {
    const opens = fan.map((corner) => cut[sideEdge[corner]!] === 1 || edges[sideEdge[corner]!]!.faces.length === 1);
    const copies = Math.max(1, opens.filter(Boolean).length);
    // faces before the first opening belong with those after the last
    let copy = copies - 1;
    fan.forEach((corner, i) => {
      if (opens[i]) copy = (copy + 1) % copies;
      copyAt[corner] = origVertex.length + copy;
    });
    for (let i = 0; i < copies; i++) origVertex.push(v);
  });
  return {
    vertices: origVertex.map((v) => vertices[v]!),
    faces: faces.map((_, f): Triangle => [copyAt[3 * f]!, copyAt[3 * f + 1]!, copyAt[3 * f + 2]!]),
    origVertex,
    origFace: faces.map((_, f) => f),
    vents: [],
  };
}

/** Faces that still hang together after the cuts */
export function piecesLeft({ across, sideEdge }: Topology, cut: Uint8Array): number[][] {
  return piecesAcross(across.map((other, side) => (cut[sideEdge[side]!] ? -1 : other)));
}
