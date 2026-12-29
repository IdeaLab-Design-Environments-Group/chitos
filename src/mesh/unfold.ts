import { hypot } from "../geometry/vec3.js";
import { cutAlongEdges, cutFlags, piecesLeft, type CutMesh } from "./cut-edges.js";
import { layFlat, overlaps } from "./flat-layout.js";
import { innerEdges, type Topology } from "./mesh.js";
import { shortestPaths } from "./plan-cuts.js";
import { PipelineError, type Vec2 } from "./types.js";
import { cutVents } from "./vents.js";

/** Most rounds of further cuts */
const MOST_ROUNDS = 64;
/** ms. A surface with many saddles could otherwise take minutes */
const MOST_TIME = 20000;
/** Most work to look for one swap of cuts: a unit for each trial and for each saddle in it */
const MOST_SWAP_WORK = 30000;

export class OutOfTimeError extends PipelineError {
  constructor() {
    super("unfold", "looking for cuts took too long");
  }
}

export interface UnfoldOptions {
  /** Rigid tile of each face. Further cuts go through a tile only where nothing else helps. */
  tileOf?: readonly number[];
  /** Date.now() at which to give up */
  deadline?: number;
}

export interface FlatSheet extends CutMesh {
  flat: Vec2[];
}

/**
 * Cuts a mesh along the plan, takes vents out at the saddles and lays it flat in one piece.
 * Cuts more, or elsewhere, until no part of the sheet lies on another.
 */
export function unfold(topo: Topology, defects: readonly number[], plan: readonly number[], { tileOf, deadline = Infinity }: UnfoldOptions = {}): FlatSheet {
  const inner = tileOf ? innerEdges(topo, tileOf) : new Set<number>();
  if (piecesLeft(topo, cutFlags(topo, plan)).length !== 1) throw new PipelineError("unfold", "the plan parts the sheet");
  const search = new CutSearch(topo, defects, plan, Math.min(Date.now() + MOST_TIME, deadline));
  for (let round = 0; ; round++) {
    const sheet = search.sheet(search.cuts);
    const overlapping = overlaps(sheet.flat, sheet.faces);
    if (overlapping.length === 0) return sheet;
    if (round === MOST_ROUNDS) throw new PipelineError("unfold", "parts of the sheet still overlap after many cuts");
    if (!search.relieve(sheet, overlapping, inner) && !(inner.size > 0 && search.relieve(sheet, overlapping, new Set()))) {
      throw new PipelineError("unfold", "no further cut keeps parts of the sheet from overlapping");
    }
  }
}

class CutSearch {
  readonly cuts: Set<number>;
  private readonly topo: Topology;
  private readonly saddles: number[];
  private readonly deadline: number;

  constructor(topo: Topology, defects: readonly number[], plan: readonly number[], deadline: number) {
    this.topo = topo;
    this.cuts = new Set(plan);
    this.saddles = [...defects.keys()].filter((v) => defects[v]! < 0);
    this.deadline = deadline;
  }

  private readonly checkTime = (): void => {
    if (Date.now() > this.deadline) throw new OutOfTimeError();
  };

  /** The mesh cut and vented, for cuts that leave it in one piece */
  private open(cuts: Iterable<number>): CutMesh {
    const cut = cutFlags(this.topo, cuts);
    const bare = cutAlongEdges(this.topo, cut);
    return this.saddles.length === 0 ? bare : cutVents(this.topo, cut, bare, this.saddles, this.checkTime);
  }

  sheet(cuts: Iterable<number>): FlatSheet {
    const open = this.open(cuts);
    return { ...open, flat: layFlat(open.vertices, open.faces) };
  }

  /** Cuts one more way in to where parts overlap, or swaps a cut for another. False if there is none, sparing the `barred` edges. */
  relieve(sheet: FlatSheet, overlapping: readonly [number, number][], barred: ReadonlySet<number>): boolean {
    const { edges, boundaryVertices, vertexEdges } = this.topo;
    // the later face of the first pair is the one to free
    const [, late] = overlapping.reduce((one, pair) => (pair[0] < one[0] || (pair[0] === one[0] && pair[1] < one[1]) ? pair : one));
    const face = sheet.faces[late]!;
    const free = (e: number): boolean => !this.cuts.has(e) && edges[e]!.faces.length === 2;

    const reached = [...this.cuts].flatMap((e) => [edges[e]!.a, edges[e]!.b]);
    const ways = shortestPaths(this.topo, [...reached, ...boundaryVertices], edges.map(({ length }, e) => (barred.has(e) ? Infinity : length)));
    const middle = (axis: "x" | "y"): number => (sheet.flat[face[0]]![axis] + sheet.flat[face[1]]![axis] + sheet.flat[face[2]]![axis]) / 3;
    const [x, y] = [middle("x"), middle("y")];
    const corners = face.map((v) => ({ v: sheet.origVertex[v]!, off: hypot(sheet.flat[v]!.x - x, sheet.flat[v]!.y - y) }));
    for (const { v } of corners.filter((c) => c.v !== -1).sort((p, q) => p.off - q.off)) {
      if (this.add(ways.to(v).filter(free))) return true;
    }

    const sides = corners.flatMap(({ v }, k) => {
      const next = corners[(k + 1) % 3]!.v;
      return v === -1 || next === -1 ? [] : vertexEdges[v]!.filter((e) => (edges[e]!.a === next || edges[e]!.b === next) && free(e) && !barred.has(e));
    });
    if (sides.sort((d, e) => edges[d]!.length - edges[e]!.length).some((e) => this.add([e]))) return true;
    return this.swap(overlapping.length, barred);
  }

  /** Adds cuts if there are any and the sheet stays in one piece with room for its vents. */
  private add(cuts: readonly number[]): boolean {
    const more = [...this.cuts, ...cuts];
    if (cuts.length === 0 || piecesLeft(this.topo, cutFlags(this.topo, more)).length !== 1 || !this.works(() => this.open(more))) return false;
    for (const e of cuts) this.cuts.add(e);
    return true;
  }

  private works(attempt: () => unknown): boolean {
    try {
      attempt();
      return true;
    } catch (err) {
      if (err instanceof PipelineError && !(err instanceof OutOfTimeError)) return false;
      throw err;
    }
  }

  /** Where every further cut would part the sheet: adds the one, and leaves out another, that make the fewest overlaps. */
  private swap(overlapping: number, barred: ReadonlySet<number>): boolean {
    const { edges, faces, vertexEdges } = this.topo;
    let work = 0;
    let least = overlapping;
    let best: (number | null)[] = [];
    const consider = (add: number, drop: number | null): void => {
      this.checkTime();
      work += 1 + this.saddles.length;
      this.works(() => {
        const { flat, faces: sheetFaces } = this.sheet([...this.cuts, add].filter((e) => e !== drop));
        const count = overlaps(flat, sheetFaces, least - 1).length;
        if (count < least) [least, best] = [count, [add, drop]];
      });
    };
    const isSaddle = new Set(this.saddles);
    for (const [add, { faces: beside }] of edges.entries()) {
      if (least === 0 || work >= MOST_SWAP_WORK) break;
      if (this.cuts.has(add) || barred.has(add) || beside.length !== 2) continue;
      const cut = cutFlags(this.topo, [...this.cuts, add]);
      const pieces = piecesLeft(this.topo, cut);
      const pieceOf = new Int32Array(faces.length);
      pieces.forEach((piece, i) => { for (const f of piece) pieceOf[f] = i; });
      if (pieces.length === 1) consider(add, null);
      for (const drop of this.cuts) {
        if (least === 0 || work >= MOST_SWAP_WORK) break;
        const { a, b, faces: [f, g] } = edges[drop]!;
        const joins = g !== undefined && pieceOf[f!] !== pieceOf[g];
        if (pieces.length - (joins ? 1 : 0) !== 1) continue;
        // a saddle needs a cut to open its vent at
        if ([a, b].some((v) => isSaddle.has(v) && vertexEdges[v]!.filter((e) => cut[e] && e !== drop).length === 0)) continue;
        consider(add, drop);
      }
    }
    const [add = null, drop = null] = best;
    if (add !== null) this.cuts.add(add);
    if (drop !== null) this.cuts.delete(drop);
    return add !== null;
  }
}
