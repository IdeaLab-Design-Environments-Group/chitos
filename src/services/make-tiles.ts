import type { TileSet } from "../model/route-result.js";
import { cutAndFold } from "../pipeline/cut-and-fold.js";
import { PipelineError } from "../pipeline/types.js";
import type { CoreModule } from "./core-module.js";

type Answer = TileSet | { error: string };

const SHEETS_NOTE = /^laid out as \d+ sheets$/;

/**
 * Tiles as JSON, or {error}. A {pattern} is joined as it is.
 * From {mesh, longestEdge, maxTiles} the core makes the surface, which is then cut and folded unless its own unfolding will do.
 */
export function makeTiles(core: Pick<CoreModule, "tiles" | "pattern">, input: string, coreUnfolding = false): string {
  if ("pattern" in (JSON.parse(input) as object)) return core.pattern(input);
  const answer = core.tiles(input);
  const surface = JSON.parse(answer) as Answer;
  if (coreUnfolding || "error" in surface) return answer;

  let cut: ReturnType<typeof cutAndFold>;
  try {
    cut = cutAndFold(surface.faces);
  } catch (err) {
    if (!(err instanceof PipelineError)) throw err;
    return JSON.stringify({ ...surface, notes: [...surface.notes, "could not cut and fold this shape, so it is unfolded the simple way"] });
  }

  const joined = core.pattern(JSON.stringify({ pattern: cut.pattern }));
  const tiles = JSON.parse(joined) as Answer;
  if ("error" in tiles) return joined;
  const sheets = new Set(tiles.faces.map((f) => f.sheet)).size;
  const notes = [
    ...surface.notes.filter((note) => !SHEETS_NOTE.test(note)),
    ...(sheets > 1 ? [`laid out as ${sheets} sheets`] : []),
    ...cut.notes,
    ...tiles.notes,
  ];
  return JSON.stringify({ ...tiles, notes: [...new Set(notes)] });
}
