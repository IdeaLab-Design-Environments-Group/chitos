/** Cut handle loops (tree-cotree) so a genus-g mesh becomes genus 0 before unfolding. */
import { buildTopology, countBoundaryLoops, eulerCharacteristic, innerEdges } from "./mesh.js";
import { cutAlongEdges } from "./unfold.js";
import type { ConditionReport, TriMesh } from "./types.js";

/** Max handle-cutting rounds, each removes at least one handle. */
const MAX_ROUNDS = 8;

function genusOf(mesh: TriMesh): number {
  const topo = buildTopology(mesh);
  const chi = eulerCharacteristic(mesh, topo);
  const b = countBoundaryLoops(mesh, topo);
  return (2 - b - chi) / 2;
}

/** Depth-first spanning forest that takes other edges only where the `first` ones lead no further. */
function spanningForest(
  count: number,
  edgesOf: readonly (readonly number[])[],
  across: (e: number, from: number) => number | undefined,
  first: (e: number) => boolean,
): { used: Uint8Array; parentEdge: Int32Array; parent: Int32Array } {
  const used = new Uint8Array(edgesOf.reduce((most, es) => es.reduce((m, e) => Math.max(m, e + 1), most), 0));
  const parentEdge = new Int32Array(count).fill(-1);
  const parent = new Int32Array(count).fill(-1);
  const seen = new Uint8Array(count);
  for (let root = 0; root < count; root++) {
    if (seen[root]) continue;
    seen[root] = 1;
    const open = [root];
    const later: number[] = [];
    while (open.length + later.length > 0) {
      const early = open.length > 0;
      const from = (early ? open : later).pop()!;
      if (early) later.push(from);
      for (const e of edgesOf[from]) {
        const to = first(e) === early ? across(e, from) : undefined;
        if (to === undefined || seen[to]) continue;
        seen[to] = 1;
        used[e] = 1;
        parentEdge[to] = e;
        parent[to] = from;
        open.push(to);
      }
    }
  }
  return { used, parentEdge, parent };
}

/** Tree-cotree generator loop edges as topo edge ids. Empty for genus 0. */
function handleLoopEdges(mesh: TriMesh, tileOf: readonly number[]): number[] {
  const topo = buildTopology(mesh);
  const nE = topo.edges.length;
  const inner = innerEdges(topo, tileOf);

  const other = (pair: readonly number[], x: number): number | undefined => (pair[0] === x ? pair[1] : pair[0]);
  const { used: inT, parentEdge, parent: parentVertex } = spanningForest(
    mesh.vertices.length, topo.vertexEdges, (e, v) => other([topo.edges[e].a, topo.edges[e].b], v), (e) => !inner.has(e));

  // dual spanning tree over faces, via interior edges not in T
  const faceEdges: number[][] = mesh.faces.map(() => []);
  for (let e = 0; e < nE; e++) for (const f of topo.edges[e].faces) faceEdges[f].push(e);
  const { used: inC } = spanningForest(
    mesh.faces.length, faceEdges, (e, f) => (inT[e] || topo.edges[e].faces.length !== 2 ? undefined : other(topo.edges[e].faces, f)),
    (e) => inner.size === 0 || inner.has(e));

  // generators: interior edges in neither tree, cut each one's loop
  const rootPath = (v: number): Set<number> => {
    const s = new Set<number>();
    while (parentEdge[v] !== -1) {
      s.add(parentEdge[v]);
      v = parentVertex[v];
    }
    return s;
  };
  const cut = new Set<number>();
  for (let e = 0; e < nE; e++) {
    if (inT[e] || inC[e] || topo.edges[e].faces.length !== 2) continue;
    cut.add(e); // the generator edge
    // symmetric difference of the two root-paths = the T-path between its endpoints
    const pa = rootPath(topo.edges[e].a);
    const pb = rootPath(topo.edges[e].b);
    for (const x of pa) (pb.has(x) ? pb.delete(x) : cut.add(x));
    for (const x of pb) cut.add(x);
  }
  return [...cut];
}

/** Slit handle loops until genus 0. No re-weld, which would undo the cut. Rigid tiles, if given, are spared where possible. */
export function cutHandles(mesh: TriMesh, tileOf: readonly number[] = mesh.faces.map((_, f) => f)): { mesh: TriMesh; report: ConditionReport } {
  let current = mesh;
  let handlesCut = 0;
  for (let round = 0; round < MAX_ROUNDS; round++) {
    if (genusOf(current) <= 0) break;
    const topo = buildTopology(current);
    const loops = handleLoopEdges(current, tileOf);
    if (loops.length === 0) break; // genus>0 but no generators, leave it to the gate
    const cut = cutAlongEdges(current, topo, loops, new Map());
    current = cut.mesh;
    handlesCut++;
  }
  return { mesh: current, report: { pass: "handle-cut", changed: handlesCut } };
}
