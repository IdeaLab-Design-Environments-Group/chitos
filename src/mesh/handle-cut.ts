import { cutAlongEdges, cutFlags } from "./cut-edges.js";
import { buildTopology, genusOf, innerEdges, type Topology } from "./mesh.js";
import { PipelineError } from "./types.js";

/** The way back from each node of a tree to its root, −1 there */
interface Tree {
  used: Uint8Array;
  edgeTo: Int32Array;
  parent: Int32Array;
}

/** Depth-first spanning tree that takes other edges only where the `first` ones lead no further */
function spanningTree(
  edgesOf: readonly (readonly number[])[],
  across: (e: number, from: number) => number | undefined,
  first: (e: number) => boolean,
  edgeCount: number,
): Tree {
  const used = new Uint8Array(edgeCount);
  const edgeTo = new Int32Array(edgesOf.length).fill(-1);
  const parent = new Int32Array(edgesOf.length).fill(-1);
  const seen = new Uint8Array(edgesOf.length);
  seen[0] = 1;
  const open = [0];
  const later: number[] = [];
  while (open.length + later.length > 0) {
    const early = open.length > 0;
    const from = (early ? open : later).pop()!;
    if (early) later.push(from);
    for (const e of edgesOf[from]!) {
      const to = first(e) === early ? across(e, from) : undefined;
      if (to === undefined || seen[to]) continue;
      seen[to] = 1;
      used[e] = 1;
      edgeTo[to] = e;
      parent[to] = from;
      open.push(to);
    }
  }
  return { used, edgeTo, parent };
}

/** Edges of a loop round and one along each handle: those a tree over the vertices closes with each edge that a tree over the faces leaves too */
function handleLoops(topo: Topology, inner: ReadonlySet<number>): Set<number> {
  const { edges, vertexEdges, sideEdge, faces } = topo;
  const other = ([p, q]: readonly number[], x: number): number => (p === x ? q! : p!);
  const tree = spanningTree(vertexEdges, (e, v) => other([edges[e]!.a, edges[e]!.b], v), (e) => !inner.has(e), edges.length);
  const faceEdges = faces.map((_, f) => [0, 1, 2].map((k) => sideEdge[3 * f + k]!).sort((a, b) => a - b));
  const dual = spanningTree(
    faceEdges, (e, f) => (tree.used[e] || edges[e]!.faces.length !== 2 ? undefined : other(edges[e]!.faces, f)),
    (e) => inner.size === 0 || inner.has(e), edges.length);

  const wayBack = (v: number): Set<number> => {
    const way = new Set<number>();
    for (; tree.edgeTo[v] !== -1; v = tree.parent[v]!) way.add(tree.edgeTo[v]!);
    return way;
  };
  const loops = new Set<number>();
  edges.forEach(({ a, b, faces: beside }, e) => {
    if (tree.used[e] || dual.used[e] || beside.length !== 2) return;
    loops.add(e);
    const [wayA, wayB] = [wayBack(a), wayBack(b)];
    for (const x of wayA) if (!wayB.has(x)) loops.add(x);
    for (const x of wayB) if (!wayA.has(x)) loops.add(x);
  });
  return loops;
}

/** Slits a mesh with handles, as a mug has one, so that it can be laid flat. Rigid tiles, if given, are spared where possible. */
export function cutHandles(topo: Topology, tileOf?: readonly number[]): Topology {
  if (genusOf(topo) <= 0) return topo;
  const loops = handleLoops(topo, tileOf ? innerEdges(topo, tileOf) : new Set());
  const open = buildTopology(cutAlongEdges(topo, cutFlags(topo, loops)));
  if (genusOf(open) > 0) throw new PipelineError("mesh", "a handle is left");
  return open;
}
