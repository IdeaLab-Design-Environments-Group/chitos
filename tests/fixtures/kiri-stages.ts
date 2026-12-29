import { dropDegenerates, weldVertices } from "../../src/mesh/conditioning.js";
import { angleDefects } from "../../src/mesh/curvature.js";
import { cutHandles } from "../../src/mesh/handle-cut.js";
import { buildTopology, type Topology } from "../../src/mesh/mesh.js";
import { planCuts } from "../../src/mesh/plan-cuts.js";
import type { TriMesh } from "../../src/mesh/types.js";
import { type FlatSheet, unfold } from "../../src/mesh/unfold.js";

export interface Planned {
  topo: Topology;
  defects: number[];
  plan: number[];
}

/** A mesh and where kiri plans to cut it, every triangle a face of its own */
export function kiriPlan(input: TriMesh): Planned {
  const topo = cutHandles(buildTopology(dropDegenerates(weldVertices(input))));
  const defects = angleDefects(topo);
  return { topo, defects, plan: planCuts(topo, defects) };
}

/** A mesh through kiri's stages with kiri's settings */
export function kiriStages(input: TriMesh): FlatSheet {
  const { topo, defects, plan } = kiriPlan(input);
  return unfold(topo, defects, plan);
}
