# Cut and fold

How a mesh becomes flat tiles. The stages are those of [kiri](https://github.com/IdeaLab-Design-Environments-Group/Kiri), so the sheet is the one kiri cuts.

1. The core (`core/src/mesh_*.cpp`, command `tiles`) welds and simplifies the mesh to at most the wanted number of tiles, merges triangles in one plane into polygon tiles, scales them so that the longest edge has the wanted length, and unfolds them.
2. `src/pipeline/cut-and-fold.ts` cuts and lays out that surface by the stages below. Where the core changed nothing it cuts the triangles of the file itself. Tiles stay whole unless cutting through them loses less of the surface to vents.
3. The core (command `pattern`) joins the tiles into a net: folds, seams, joint names and the printed outline of each tile.

`src/services/make-tiles.ts` runs the three steps. Where the stages find no cuts it keeps the core's own unfolding from step 1 and says so in the notes. Designs saved without a pattern also use that unfolding, so that their parts stay in place.

| Stage | Entry point | Result |
|---|---|---|
| Conditioning | `conditioning.ts › condition` | clean triangle mesh |
| Handle cutting | `handle-cut.ts › cutHandles` | mesh of genus 0 |
| Topology | `mesh.ts › buildTopology` | edges, vertex fans, boundary |
| Curvature | `curvature.ts › angleDefects` | angle defect of each vertex |
| Cut planning | `plan-cuts.ts › planCuts` | edges to cut |
| Seamed unfold | `unfold.ts › seamedUnfold` | flat layout without overlaps |
| Placement | `route-seams.ts › placeSheet` | sheet with folds and cuts |

Every stage throws a `PipelineError` that names it. Each vertex of the sheet keeps `origVertex`, its vertex in the mesh or -1 where a vent made it, and `goalPos`, its place on the solid.

## Conditioning

1. `weldVertices`: merges coincident vertices quantised to 1e-4 mm. A vertex with no match in its own cell also welds to a vertex in a neighbouring cell within 1e-4 mm per axis, so copies straddling a cell boundary still merge. STL soup depends on this pass.
2. `dropDegenerates`: removes zero-area faces and unreferenced vertices.
3. `keepLargestComponent`: keeps the largest edge-connected shell. `cut-and-fold.ts` splits the pieces first and cuts each one, so nothing is dropped there.
4. `orientFaces`: makes winding consistent by BFS across shared edges, and throws if the surface is non-orientable. A duplicate face (two faces on the same three vertices) or a non-manifold edge (shared by more than two faces) would also fail that check, so each is caught first and thrown under its own name.

`assertGenusZero` computes genus from the Euler characteristic, boundary loop count and component count (`g = (2C − b − χ)/2`). It rejects meshes with more than one component or with genus above zero.

### Handle cutting

Before that gate runs, `cutHandles` slits open any handles, so a torus-like mesh becomes a genus-0 surface with extra boundary. It uses a tree-cotree decomposition: a primal spanning tree, a dual spanning tree over the remaining edges, and the leftover edges as homology generators. Each generator plus its tree path forms a loop to cut. The surgery reuses `unfold.ts › cutAlongEdges`. Rounds are capped at `MAX_ROUNDS = 8`. The result is deliberately not re-welded, because welding would merge the lips back together.

## Curvature

`curvature.ts` is the only place angle defects are computed:

- `angleDefects`: δ(v) = 2π − Σαᵢ(v) per interior vertex, classified as `positive`, `negative` or `flat` (|δ| ≤ `FLAT_EPS` = 1e-6). Boundary vertices report 0 and `boundary`.
- `signedDihedral`: the fold angle at an interior edge, with mountain positive. Planning and classification both use it.

A δ > 0 vertex (a cone point, such as a cube corner) has too much curvature to lie flat and needs material removed. A δ < 0 vertex (a saddle) has too much material and needs a vent.

## Cut planning

`plan-cuts.ts › planCuts` decides where cuts go, under one invariant stated in its header: **the cut sheet must stay one connected piece**.

### Terminals

Each vertex gets an action in `CutPlan.perVertexAction`:

| Class | Action | Becomes a cut terminal |
|---|---|---|
| δ > 0 | `dart` (default), or `tuck` under `strategy: "tuck-all"` or a losing `hybrid` comparison | if `dart` |
| δ < 0 | `slit` | always ("tucking cannot supply missing angle") |
| flat or boundary | `none` | no |

Under `hybrid`, a vertex is darted when its weighted path to the boundary costs no more than `tuckCostScale · δ(v) · r̄(v)`, where r̄ is the mean one-ring edge length. A closed mesh has no boundary path, so it falls back to dart.

### Edge weights and connection

The weight of an edge is `len(e) + λ·(1 − |θ_e|/π)`, where θ is its fold angle. With λ > 0, sharp ridges get cheaper, so cuts tend to follow existing fold lines where they are less visible. At the default λ = 0, routing is by length only.

Terminals are then connected:

1. Dijkstra (`shortestPaths`) from each terminal. Boundary vertices are passed as `noTransit`: a path may end on the boundary but never pass through it.
2. Each boundary loop acts as one pseudo-terminal (`boundaryLoops`). Prim's MST runs over the metric closure of the terminals and the loops, so each loop joins the tree at most once. With more than one loop the tree also joins the loops to each other, even with no cut terminals, which is what lets an open cylinder flatten with one rim-to-rim seam.
3. Each MST pair is expanded back into mesh-edge paths, and `spanningForest` prunes any cycles the union created.
4. Special case: one terminal on a closed mesh gets a single dangling slit along its cheapest edge.
5. With `leafPruning` on, degree-1 dart leaves with δ below `leafPruneDeltaMax` are demoted to tucks and their branch is removed.

A forest with at most one contact per boundary loop cannot disconnect the sheet. `CutPlan.cost` records total length, the visibility term and λ.

## Seamed unfolding

`unfold.ts › seamedUnfold` cuts the mesh along the plan, adds vents, lays the result flat, and adds relief cuts until the layout has no overlaps.

**Cutting** (`cutAlongEdges`). Each vertex is split into one copy per fan wedge, using cut edges as separators. Each cut edge's two boundary copies are recorded as a `LipPair`.

**Vents.** At every δ < 0 slit vertex, `cutAlongEdges` removes a sliver of total angle |δ| from the larger wedge, starting at its leading lip. Whole faces are consumed while they fit, and the face where the remainder lands is split. After this, every interior vertex carries exactly 2π of flat material. The slit is zero-width in the flat pattern and opens into a small hole when folded. Each sliver is recorded as a `VentRecord`.

**Flattening** (`flat-layout.ts › unfoldPatch`, with the overlap tests `findSelfOverlap` and `countFlatOverlaps`). A BFS over the face dual places each new face from its shared edge, using 3D edge lengths, so the layout is isometric by construction. A mismatch on a non-tree edge throws, because that means the patch was not developable (a planner bug, not a relief case).

**Relief** (`addReliefCut`). When two flat faces overlap, the stage routes a shortest interior path from the existing cut graph or boundary to the later face's vertex, so that limb swings free on the next pass. Every candidate is test-cut first and accepted only if the sheet stays in one piece. When the cut graph already reaches every vertex and any addition would close a cycle, it falls back to a greedy add-or-swap search that must strictly reduce the overlap count. The loop is capped at `RELIEF_MAX = 64`.

**Optional pruning** (`pruneRelief`). Afterwards, each relief edge is re-tested in reverse order and dropped if the sheet still develops cleanly without it. Planned cuts are never offered for removal. The pass is capped at `PRUNE_MAX_PASSES = 4` and `PRUNE_MAX_TRIALS = 256`.

## Placement

`placeSheet` moves the sheet into the positive quadrant with a 5 mm margin and measures each fold on the solid. An edge with one face is a cut, one with two is a fold, or flat within one tile.

## Printed tiles

`side_gaps` and `printed_tile` in `core/src/cables.cpp` make each tile 0.8 mm smaller on every side, and more where two tiles close onto their outer sides. The app gets the outlines as `plate` and `gap` in the JSON (`schema/tiles.schema.json`). `src/model/printed-tile.ts` draws the hinge gaps of kiri's 3D-printed view on top.
