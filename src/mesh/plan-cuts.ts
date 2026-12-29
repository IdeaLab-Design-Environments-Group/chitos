import { boundaryLoops, innerEdges, type Topology } from "./mesh.js";
import { PipelineError } from "./types.js";

export interface PlanOptions {
  /** Rigid tile of each face. A tile is cut through only where no way along its sides is left. */
  tileOf?: readonly number[];
  /** Picks another plan among those of equal length, which are else told apart by rounding only */
  variant?: number;
}

/** Relative difference in length that counts as none */
const EQUAL_LENGTH = 1e-6;

/** A number from 0 to 1 that looks random, the same on every machine */
function noise(variant: number, e: number): number {
  let x = Math.imul(variant + 1, 0x9e3779b1) ^ Math.imul(e + 1, 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 15), 0x2c1b3c6d);
  x = Math.imul(x ^ (x >>> 12), 0x297a2d39);
  return ((x ^ (x >>> 15)) >>> 0) / 2 ** 32;
}

/** Shortest ways along edges from the nearest of some vertices */
export interface Paths {
  distance: Float64Array;
  /** The edges back from a vertex, last first */
  to(v: number): number[];
}

/** Dijkstra. A way may end at one of the `ends` but not go on from it. */
export function shortestPaths(topo: Topology, sources: Iterable<number>, weights: ArrayLike<number>, ends?: ReadonlySet<number>): Paths {
  const count = topo.vertices.length;
  const distance = new Float64Array(count).fill(Infinity);
  const edgeTo = new Int32Array(count).fill(-1);
  const before = new Int32Array(count);
  const done = new Uint8Array(count);
  for (const v of sources) distance[v] = 0;
  for (;;) {
    let u = -1;
    for (let v = 0; v < count; v++) if (!done[v] && distance[v]! < (u === -1 ? Infinity : distance[u]!)) u = v;
    if (u === -1) break;
    done[u] = 1;
    if (ends?.has(u) && distance[u]! > 0) continue;
    for (const e of topo.vertexEdges[u]!) {
      const { a, b } = topo.edges[e]!;
      const v = a === u ? b : a;
      const reached = distance[u]! + weights[e]!;
      if (reached >= distance[v]! - 1e-12) continue;
      distance[v] = reached;
      edgeTo[v] = e;
      before[v] = u;
    }
  }
  const to = (v: number): number[] => {
    const edges: number[] = [];
    for (let at = v; edgeTo[at] !== -1; at = before[at]!) edges.push(edgeTo[at]!);
    return edges;
  };
  return { distance, to };
}

/** What the cuts have to join: a vertex that is not flat, or a loop of the boundary */
interface Node {
  /** Shortest ways from here */
  from: Paths;
  /** The vertex, or the one of the loop nearest to another node */
  nearest(from: Paths): number;
}

/**
 * Edges to cut so that every vertex that is not flat lies on a cut and all cuts join up, by the shortest ways there are.
 * On an open surface each saddle has a cut of its own to the boundary, or its vent would swallow other saddles.
 */
export function planCuts(topo: Topology, defects: readonly number[], { tileOf, variant }: PlanOptions = {}): number[] {
  const weights = topo.edges.map(({ length }, e) => (variant === undefined ? length : length * (1 + EQUAL_LENGTH * noise(variant, e))));
  if (tileOf) {
    const longerThanAnyWayRound = weights.reduce((sum, w) => sum + w, 0);
    for (const e of innerEdges(topo, tileOf)) weights[e]! += longerThanAnyWayRound;
  }
  const loops = boundaryLoops(topo);
  const { boundaryVertices } = topo;
  const cuts = new Set<number>();
  const joined: number[] = [];
  defects.forEach((defect, v) => { if (defect > 0 || (defect < 0 && loops.length === 0)) joined.push(v); });
  if (loops.length > 0) {
    const toBoundary = shortestPaths(topo, boundaryVertices, weights);
    defects.forEach((defect, v) => { if (defect < 0) for (const e of toBoundary.to(v)) cuts.add(e); });
  }
  const nodes = [
    ...joined.map((v): Node => ({ from: shortestPaths(topo, [v], weights, boundaryVertices), nearest: () => v })),
    ...loops.map((loop): Node => ({
      from: shortestPaths(topo, loop, weights, new Set([...boundaryVertices].filter((v) => !loop.includes(v)))),
      nearest: ({ distance }) => loop.reduce((best, v) => (distance[v]! < distance[best]! ? v : best)),
    })),
  ];
  for (const way of shortestTree(nodes, joined.length)) for (const e of way) cuts.add(e);
  const forest = withoutCycles(topo, cuts, loops);
  if (forest.length === 0 && joined.length === 1) {
    // a single vertex has nothing to join but needs a cut all the same
    forest.push(topo.vertexEdges[joined[0]!]!.reduce((best, e) => (weights[e]! < weights[best]! ? e : best)));
  }
  return forest.sort((a, b) => a - b);
}

/** Ways that join all nodes, each the shortest from a node already joined (Prim). The first `vertices` nodes are single vertices. */
function shortestTree(nodes: readonly Node[], vertices: number): number[][] {
  const ways: number[][] = [];
  const open = new Set(nodes.keys());
  const links = nodes.map(() => ({ distance: Infinity, order: 0, way: (): number[] => [] }));
  for (let added = 0; open.delete(added) && open.size > 0;) {
    for (const i of open) {
      // from a loop where one end is a loop
      const [start, end] = i >= vertices && added < vertices ? [nodes[i]!, nodes[added]!] : [nodes[added]!, nodes[i]!];
      const at = end.nearest(start.from);
      const distance = start.from.distance[at]!;
      if (distance < links[i]!.distance) links[i] = { distance, order: ways.length, way: () => start.from.to(at) };
    }
    added = [...open].reduce((best, i) => (links[i]!.distance < links[best]!.distance || (links[i]!.distance === links[best]!.distance && links[i]!.order < links[best]!.order) ? i : best));
    if (links[added]!.distance === Infinity) throw new PipelineError("unfold", "the mesh is in several pieces");
    ways.push(links[added]!.way());
  }
  return ways;
}

/** The cuts but for those that would close a ring, also one by way of the boundary */
function withoutCycles(topo: Topology, cuts: Iterable<number>, loops: readonly (readonly number[])[]): number[] {
  const parent = topo.vertices.map((_, v) => v);
  for (const loop of loops) for (const v of loop) parent[v] = loop[0]!;
  const rootOf = (v: number): number => {
    while (parent[v] !== v) v = parent[v] = parent[parent[v]!]!;
    return v;
  };
  return [...cuts].filter((e) => {
    const [a, b] = [rootOf(topo.edges[e]!.a), rootOf(topo.edges[e]!.b)];
    parent[a] = b;
    return a !== b;
  });
}
