import type { PolyMesh } from "../model/design.js";
import type { TileSet } from "../model/route-result.js";
import { cutAndFold, CutAndFoldError } from "../pipeline/cut-and-fold.js";
import type { CoreModule } from "./core-module.js";

type Answer = TileSet | { error: string };

const SHEETS_NOTE = /^laid out as \d+ sheets$/;

/**
 * Tiles as JSON, or {error}. A {pattern} is joined as it is.
 * From {mesh, longestEdge, maxTiles} the core makes the surface, which is then cut and folded unless its own unfolding will do.
 * A mesh the core has nothing to say about is itself cut, so that the sheet is the one of kirigamize.
 */
export function makeTiles(core: Pick<CoreModule, "tiles" | "pattern">, input: string, coreUnfolding = false): string {
  const given = JSON.parse(input) as { mesh: PolyMesh } | { pattern: unknown };
  if ("pattern" in given) return core.pattern(input);
  const answer = core.tiles(input);
  const surface = JSON.parse(answer) as Answer;
  if (coreUnfolding || "error" in surface) return answer;

  let cut: ReturnType<typeof cutAndFold>;
  try {
    const asGiven = surface.notes.every((note) => SHEETS_NOTE.test(note));
    cut = cutAndFold(surface.faces, asGiven ? given.mesh : undefined);
  } catch (err) {
    if (!(err instanceof CutAndFoldError)) throw err;
    return JSON.stringify({ ...surface, notes: [...surface.notes, `used the simple unfolding instead of cut and fold: ${err.message}`] });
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
