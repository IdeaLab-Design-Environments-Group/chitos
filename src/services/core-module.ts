/** The C++ core compiled to WASM: public/core/chitos.mjs, built by `npm run wasm`. */
export interface CoreModule {
  /** {mesh, longestEdge, maxTiles} to {tiles, notes}, each tile in its own plane and not laid out yet, or {error} */
  surface(input: string): string;
  /** {pattern}, as in core/schema/design.schema.json, to core/schema/tiles.schema.json without the notes, or {error} */
  pattern(input: string): string;
  /**
   * A design and {footprint name: .kicad_mod text} to core/schema/result.schema.json, or {error}.
   * onSolution gets a full result each time a better routing is found.
   */
  route(design: string, footprints: string, onSolution: (result: string) => void): string;
}

/** Default export of chitos.mjs */
export type CoreFactory = (options?: { locateFile?: (file: string) => string }) => Promise<CoreModule>;
