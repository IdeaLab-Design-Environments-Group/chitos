import type { NetScene } from "../../../src/model/net-scene.js";
import type { Vec3 } from "../../../src/model/route-result.js";
import { jointScene } from "../fixtures/joint-scene.js";

const HOLE_RADIUS = 0.4;

/** Where the male tails leave the back of the housing, in the pin tile's frame; that tile lies flat in its place */
export function tailExits(scene: NetScene): Vec3[] {
  const { pogoPairs, pogoConnectors } = scene.result!;
  return pogoPairs.map(({ connector, base3d, pos3d }): Vec3 => {
    const { maleHeight, standoff } = pogoConnectors[connector]!;
    const on = (k: 0 | 1 | 2): number => base3d[k] + ((base3d[k] - pos3d[k]) / standoff) * maleHeight;
    return [on(0), on(1), on(2)];
  });
}

/** How far a hole lies out from below its tail: under the housing it would be covered, so it is 1 mm clear of it */
function lead(dihedral: number, width: number): number {
  const edge = (-width / 2) * Math.cos(dihedral);
  return edge > -HOLE_RADIUS ? edge + 1 + HOLE_RADIUS : 0;
}

/** A joint with its male tail holes where the router drills them; the joint is on the tile's right */
export function tailScene(dihedral: number, pins = 2): NetScene {
  const scene = jointScene(dihedral, pins);
  const exits = tailExits(scene);
  const out = lead(dihedral, scene.result!.pogoConnectors[0]!.width);
  const pogoPairs = scene.result!.pogoPairs.map((pair, i) => {
    const [x, y, z] = exits[i]!;
    return { ...pair, pin: { ...pair.pin, pos: [x - out, y] as const }, riser: -z };
  });
  return { ...scene, result: { ...scene.result!, pogoPairs } };
}
