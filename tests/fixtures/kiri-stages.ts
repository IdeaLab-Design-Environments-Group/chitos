import { condition } from "../../src/mesh/conditioning.js";
import { angleDefects } from "../../src/mesh/curvature.js";
import { cutHandles } from "../../src/mesh/handle-cut.js";
import { buildTopology } from "../../src/mesh/mesh.js";
import { planCuts } from "../../src/mesh/plan-cuts.js";
import { placeSheet } from "../../src/mesh/route-seams.js";
import type { Sheet, TriMesh, UnfoldResult } from "../../src/mesh/types.js";
import { seamedUnfold } from "../../src/mesh/unfold.js";

/** A mesh through kiri's stages with kiri's settings, every triangle a face of its own */
export function kiriStages(input: TriMesh): { unfold: UnfoldResult; sheet: Sheet } {
  const { mesh } = cutHandles(condition(input).mesh);
  const topo = buildTopology(mesh);
  const defects = angleDefects(mesh, topo);
  const unfold = seamedUnfold(mesh, topo, planCuts(mesh, topo, defects, { lambda: 0, strategy: "dart" }), defects);
  return { unfold, sheet: placeSheet(unfold, { mesh, topo, defects }) };
}
