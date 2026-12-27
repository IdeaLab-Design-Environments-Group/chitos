import { condition } from "../../../src/pipeline/conditioning.js";
import { angleDefects } from "../../../src/pipeline/curvature.js";
import { cutHandles } from "../../../src/pipeline/handle-cut.js";
import { buildTopology } from "../../../src/pipeline/mesh.js";
import { planCuts } from "../../../src/pipeline/plan-cuts.js";
import { placeSheet } from "../../../src/pipeline/route-seams.js";
import type { Sheet, TriMesh, UnfoldResult } from "../../../src/pipeline/types.js";
import { seamedUnfold } from "../../../src/pipeline/unfold.js";

/** A mesh through kiri's stages with kiri's settings, every triangle a face of its own */
export function kiriStages(input: TriMesh): { unfold: UnfoldResult; sheet: Sheet } {
  const { mesh } = cutHandles(condition(input).mesh);
  const topo = buildTopology(mesh);
  const defects = angleDefects(mesh, topo);
  const unfold = seamedUnfold(mesh, topo, planCuts(mesh, topo, defects, { lambda: 0, strategy: "dart" }), defects);
  return { unfold, sheet: placeSheet(unfold, { mesh, topo, defects }) };
}
