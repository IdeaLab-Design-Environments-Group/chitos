import type { NetScene } from "../../../src/model/net-scene.js";
import type { Vec3 } from "../../../src/model/route-result.js";
import { jointScene } from "../fixtures/joint-scene.js";

/** Where the male tails leave the back of the housing, in the pin tile's frame; that tile lies flat in its place */
export function tailExits(scene: NetScene): Vec3[] {
  const { pogoPairs, pogoConnectors } = scene.result!;
  return pogoPairs.map(({ connector, base3d, pos3d }): Vec3 => {
    const { maleHeight, standoff } = pogoConnectors[connector]!;
    const on = (k: 0 | 1 | 2): number => base3d[k] + ((base3d[k] - pos3d[k]) / standoff) * maleHeight;
    return [on(0), on(1), on(2)];
  });
}

/** A joint with its male tail holes square below the tails, as the router drills them */
export function tailScene(dihedral: number, pins = 2): NetScene {
  const scene = jointScene(dihedral, pins);
  const exits = tailExits(scene);
  const pogoPairs = scene.result!.pogoPairs.map((pair, i) => {
    const [x, y, z] = exits[i]!;
    return { ...pair, pin: { ...pair.pin, pos: [x, y] as const }, riser: -z };
  });
  return { ...scene, result: { ...scene.result!, pogoPairs } };
}
