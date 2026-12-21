/** The C++ core compiled to WASM: public/core/chitos.mjs, built by `npm run wasm`. */
export interface CoreModule {
  /** {mesh, longestEdge, maxTiles} to schema/tiles.schema.json, or {error} */
  tiles(input: string): string;
  /**
   * A design and {footprint name: .kicad_mod text} to schema/result.schema.json, or {error}.
   * onSolution gets a full result each time a better routing is found.
   */
  route(design: string, footprints: string, onSolution: (result: string) => void): string;
}

/** Default export of chitos.mjs */
export type CoreFactory = (options?: { locateFile?: (file: string) => string }) => Promise<CoreModule>;
