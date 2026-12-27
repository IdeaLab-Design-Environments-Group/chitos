import type { PatternTile, PolyMesh } from "../model/design.js";
import type { TileSet, Vec2, Vec3 } from "../model/route-result.js";
import { cutAndFold, CutAndFoldError } from "../pipeline/cut-and-fold.js";
import type { CoreModule } from "./core-module.js";

type Failure = { error: string };

export interface MadeTiles {
  tiles: TileSet;
  /** What the tiles were joined from, to store */
  pattern: readonly PatternTile[];
}

/** Of a mm, far below what the core tells apart. Keeps files short */
const DECIMALS = 6;

/**
 * MadeTiles as JSON, or {error}. A {pattern} is joined as it is.
 * From {mesh, longestEdge, maxTiles} the core makes the surface, which is then cut and folded.
 * A mesh the core has nothing to say about is itself cut, so that the sheet is the one of kiri.
 */
export function makeTiles(core: Pick<CoreModule, "surface" | "pattern">, input: string): string {
  const given = JSON.parse(input) as { mesh: PolyMesh } | { pattern: readonly PatternTile[] };
  if ("pattern" in given) return join(core, given.pattern, []);
  const answer = core.surface(input);
  const surface = JSON.parse(answer) as { tiles: PatternTile[]; notes: string[] } | Failure;
  if ("error" in surface) return answer;
  try {
    const cut = cutAndFold(surface.tiles, surface.notes.length === 0 ? given.mesh : undefined);
    return join(core, cut.pattern.map(onGrid), [...surface.notes, ...cut.notes]);
  } catch (err) {
    if (!(err instanceof CutAndFoldError)) throw err;
    return JSON.stringify({ error: `this model cannot be cut and folded: ${err.message}` } satisfies Failure);
  }
}

function join(core: Pick<CoreModule, "pattern">, pattern: readonly PatternTile[], notes: string[]): string {
  const answer = core.pattern(JSON.stringify({ pattern }));
  const net = JSON.parse(answer) as Omit<TileSet, "notes"> | Failure;
  if ("error" in net) return answer;
  const sheets = new Set(net.faces.map((f) => f.sheet)).size;
  const tiles: TileSet = { ...net, notes: [...(sheets > 1 ? [`laid out as ${sheets} sheets`] : []), ...notes] };
  return JSON.stringify({ tiles, pattern } satisfies MadeTiles);
}

function onGrid({ flat, folded }: PatternTile): PatternTile {
  const tidy = (v: number): number => Number(v.toFixed(DECIMALS)) + 0;
  return { flat: flat.map((p) => p.map(tidy) as unknown as Vec2), folded: folded.map((p) => p.map(tidy) as unknown as Vec3) };
}
