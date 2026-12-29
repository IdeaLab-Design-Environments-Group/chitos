# Development

Design electronics on rigid tiles that fold into a solid: load an FKLD pattern or a mesh, place parts, wire the nets, press Route, fold it, thread it, export it. Cables run on the tiles and through holes, and pogo connectors join tiles where they meet. Everything runs in the browser: <https://idealab-design-environments-group.github.io/chitos/>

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
| `npm run parts` | writes `src/parts/fab-parts.generated.json` from `src/parts/fab/*.kicad_mod` |
| `npm run examples` | makes `public/examples/*.fkld` and their pictures from `public/examples/models/*.stl`. Circuits that changed are routed with `build/chitos` |
| `npm run models` | converts the 3D models of the parts |

The core on its own:

```sh
cmake -S . -B build -G Ninja && cmake --build build
ctest --test-dir build -LE slow   # without -LE slow: full solves too
npx vite-node scripts/router-input.ts public/examples/house.fkld > design.json
build/chitos route design.json result.json
```

## Files

Designs are [FKLD](https://github.com/IdeaLab-Design-Environments-Group/FKLD) files: the flat pattern, its folded form, and the circuit in FKLD's [circuit extension](https://github.com/IdeaLab-Design-Environments-Group/FKLD/blob/main/extensions/circuit/README.md), with the routing once there is one. `src/design/fkld-pattern.ts` and `src/design/design-io.ts` read and write them. FKLD is a dependency pinned to a commit in `package.json`, it is not copied here.

An FKLD or FOLD file without a circuit opens too if it has a folded form, scaled to 70 mm along its longest side. A mesh is made that large and cut into at most 12 tiles.

The circuits of the microcontroller examples are listed in `scripts/examples/circuits.ts`.

## Layout

C++ (the core, a command line and WASM) and TypeScript (the app) sit side by side, sorted by what they are about:

```text
src/base/         errors, sizes and rules of the hardware
src/schema/       JSON between core and app, and its types
src/geometry/     vectors, polygons, the net of tiles, room for cables
src/mesh/         mesh files, cut and fold, mesh to tiles
src/parts/        KiCad fab library (fab/), its reader, pogo connectors
src/design/       the design: commands, checks, files, examples
src/routing/      router and verifier
src/threading/    cables as they are threaded by hand
src/fabrication/  printed tiles and exports
src/engine/       entry points of the core, and the worker that runs it
src/ui/           DOM helpers, pages, dialogs
src/viewer/       flat and folded views, threading animation
src/editor/       the Electronics page
src/app/          start, controller, the other screens, styles
tests/            the same sections, plus architecture/ and fixtures/
public/examples/  FKLD files, their pictures, and the meshes both are made from
public/parts/     3D models of parts
scripts/          builds the WASM, the examples and the part models
```

A section imports only those above it in this list, in both languages, and screens leave meshes and the core to `src/app/main.ts` and `src/app/design-controller.ts` (`tests/architecture`). The core alone reads footprints, joins tiles, names joints and outlines printed tiles; the app takes these from its JSON.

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
