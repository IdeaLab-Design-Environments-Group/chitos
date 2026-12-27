# Development

Design electronics on rigid tiles that fold into a solid: load a mesh, place parts, wire the nets, press Route, fold it, thread it, export it. Cables run on the tiles and through holes, and pogo connectors join tiles where they meet. Everything runs in the browser: <https://idealab-design-environments-group.github.io/chitos/>

How a mesh is cut: [cut and fold](cut-and-fold.md).

## Run it

Needs Node 20 and, for the core, CMake, Ninja and Emscripten (`brew install cmake ninja emscripten`).

```sh
npm ci
npm run wasm   # builds the core into public/core
npm run dev
```

| Command | What it does |
|---|---|
| `npm run build` | type check, then the site into `dist/` |
| `npm test` | app tests. Those that need the core are skipped until `npm run wasm` has run |
| `npm run parts` | writes `src/model/fab-parts.generated.json` from `footprints/fab/*.kicad_mod` |
| `npm run pictures` | draws the example pictures |
| `npm run models` | converts the 3D models of the parts |

The core on its own:

```sh
cmake -S core -B core/build -G Ninja && cmake --build core/build
ctest --test-dir core/build -LE slow   # without -LE slow: full solves too
core/build/chitos route design.json result.json
```

## Layout

```text
core/          C++ core: mesh to tiles, KiCad footprints, router, checks. Command line and WASM
schema/        JSON between core and app
footprints/    KiCad fab library
src/core/      errors and vectors, imports nothing
src/model/     design, commands, exports
src/pipeline/  mesh files, cut and fold
src/services/  the core in a worker
src/view/      DOM, SVG, three.js
src/controller/
tests/current/ app tests, core/tests/ core tests
```

A layer imports only those above it in this list, except that views and services do not import each other and views do not import the pipeline (`tests/current/architecture`). The core alone reads footprints, joins tiles, names joints and outlines printed tiles; the app takes these from its JSON.

Every push to `main` publishes the site (`.github/workflows/deploy.yml`).

## Cite

```bibtex
@inproceedings{dayangac2026traceform,
  author    = {Dayangac, Emre and Yalcin, Sedat and Umur, Ediz},
  title     = {Traceform: A Shared Geometric Representation for Form and Strain-Aware Routed Circuits},
  booktitle = {Proceedings of the 11th ACM Symposium on Computational Fabrication},
  series    = {SCF '26},
  year      = {2026},
  month     = dec,
  location  = {Tokyo, Japan},
  publisher = {ACM},
  address   = {New York, NY, USA},
  numpages  = {3},
  note      = {Emre Dayangac and Sedat Yalcin contributed equally}
}
```
