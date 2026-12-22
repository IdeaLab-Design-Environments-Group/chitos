import { cableSizes } from "./cable-geometry.js";
import { jointName } from "./net-outlines.js";
import type { NetScene } from "./net-scene.js";
import type { PogoConnector, Vec2 } from "./route-result.js";

/** Holes for the solder tails, from the board layouts on the EDAC drawings */
const MALE_TAIL_HOLE = 0.8;
const FEMALE_TAIL_HOLE = 1;

export interface Drilling {
  kind: "cable" | "tail";
  face: number;
  pos: Vec2;
  diameter: number;
  /** As the threading steps call it */
  name: string;
}

export function usedConnectors({ result }: NetScene): readonly PogoConnector[] {
  return result?.pogoConnectors.filter((c) => c.used) ?? [];
}

/** Every hole through the tiles */
export function drillings(scene: NetScene): Drilling[] {
  const { result, joints } = scene;
  if (!result) return [];
  const diameter = 2 * cableSizes(result.params).holeRadius;
  const cables = result.holes.filter((h) => h.through)
    .map(({ id, face, pos }): Drilling => ({ kind: "cable", face, pos, diameter, name: `hole ${id}` }));
  const tails = usedConnectors(scene).flatMap((c) => c.pairs.flatMap((id, k): Drilling[] => {
    const { pin, pad } = result.pogoPairs[id]!;
    const name = `${jointName(joints, c.joint)} pin ${k + 1}`;
    return [
      { kind: "tail", ...pin, diameter: MALE_TAIL_HOLE, name: `${name} (male)` },
      { kind: "tail", ...pad, diameter: FEMALE_TAIL_HOLE, name: `${name} (female)` },
    ];
  }));
  return [...cables, ...tails];
}
