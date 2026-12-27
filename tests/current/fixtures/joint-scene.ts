/** Two 60 mm squares on a hinge folded to any angle, with one connector placed as the router does. */
import type { NetScene } from "../../../src/model/net-scene.js";
import type { Joint, PogoPair, RouteResult, Tile, TileSide, Vec2, Vec3 } from "../../../src/model/route-result.js";

const SIDE = 60;
const PITCH = 2.5;
const TAIL_HOLE = 0.8;
const [MALE_WIDTH, MALE_HEIGHT, FEMALE_WIDTH, FEMALE_HEIGHT] = [7.9, 5.2, 6.9, 4.6];

const GAP = 0.8;
const open: TileSide = { kind: "boundary", partnerFace: -1, partnerSide: -1, gap: GAP };

/** `dihedral` in radians between the inner sides: under pi for an outward fold */
export function jointScene(dihedral: number, pins = 2, connected = true): NetScene {
  const fold = Math.PI - dihedral;
  const [c, s] = [Math.cos(fold), Math.sin(fold)];
  const place = ([x, y]: Vec2, z = 0): Vec3 => [SIDE + (x - SIDE) * c + z * s, y, -(x - SIDE) * s + z * c];
  const flat: Vec2[][] = [0, SIDE].map((x) => [[x, 0], [x + SIDE, 0], [x + SIDE, SIDE], [x, SIDE]]);
  const gap = Math.max(GAP, 1.5 * Math.tan(Math.max(0, dihedral - Math.PI) / 2));
  const hinge = (partnerFace: number, partnerSide: number): TileSide => ({ kind: "hinge", partnerFace, partnerSide, gap });
  const plate = (left: number, right: number): Vec2[] => [[left, GAP], [right, GAP], [right, SIDE - GAP], [left, SIDE - GAP]];
  const faces: Tile[] = [
    {
      id: 0, sheet: 0, parent: -1, flat: flat[0]!, plate: plate(GAP, SIDE - gap), folded: flat[0]!.map(([x, y]) => [x, y, 0]),
      rotation: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], offset: [0, 0, 0], sides: [open, hinge(1, 3), open, open], hinge: null,
    },
    {
      id: 1, sheet: 0, parent: 0, flat: flat[1]!, plate: plate(SIDE + gap, 2 * SIDE - GAP), folded: flat[1]!.map((p) => place(p)),
      rotation: [[c, 0, s], [0, 1, 0], [-s, 0, c]], offset: place([0, 0]), sides: [open, open, open, hinge(0, 1)],
      hinge: { side: 3, a: [SIDE, 0], b: [SIDE, SIDE], foldAngle: fold },
    },
  ];
  const joints: Joint[] = [{ id: 0, name: "hinge 1", faceA: 0, sideA: 1, faceB: 1, sideB: 3, hinge: true, length: SIDE, dihedral, maxPins: 5 }];
  if (!connected) return { faces, joints, components: [], result: null, colors: {} };

  const half = MALE_WIDTH / 2;
  const setback = half + (dihedral < Math.PI / 2 ? (FEMALE_HEIGHT + MALE_HEIGHT) / Math.tan(dihedral) : 0);
  const lifted = dihedral > Math.PI / 2 ? (half - setback * Math.cos(dihedral)) / Math.sin(dihedral) : 0;
  const standoff = Math.max(FEMALE_HEIGHT, lifted);
  // a tail's hole is below it, or 1 mm clear of the housing where that would cover it
  const edge = -half * Math.cos(dihedral);
  const lead = edge > -TAIL_HOLE / 2 ? edge + 1 + TAIL_HOLE / 2 : 0;
  const pogoPairs = Array.from({ length: pins }, (_, index): PogoPair => {
    const pad: Vec2 = [SIDE + setback, SIDE / 2 + (index - (pins - 1) / 2) * PITCH];
    const base3d = place(pad, -standoff);
    const back3d = place(pad, -standoff - MALE_HEIGHT);
    return {
      id: index, joint: 0, connector: 0, index, pin: { face: 0, pos: [back3d[0] - lead, back3d[1]] }, pad: { face: 1, pos: pad },
      pos3d: place(pad), base3d, riser: -back3d[2], axisAngle: 0, net: "SIG",
    };
  });
  // what the leaning male housing and its tails cover, across the joint
  const [root, back] = [standoff, standoff + MALE_HEIGHT].map((z) => place([SIDE + setback, SIDE / 2], -z)[0]) as [number, number];
  const covered = (root + Math.abs(edge) + Math.min(back - Math.abs(edge), back - lead - TAIL_HOLE / 2)) / 2;
  const row = (pins - 1) * PITCH;
  const result: RouteResult = {
    version: 2, params: { cableDiameter: 1.57, holeDiameter: 1.77 }, faces, joints, holes: [], pogoPairs,
    pogoConnectors: [{
      id: 0, joint: 0, pins, male: { face: 0, pos: [covered, SIDE / 2], dir: [0, 1] },
      female: { face: 1, pos: [SIDE + setback, SIDE / 2], dir: [0, 1] },
      length: row + 16.4, width: MALE_WIDTH, femaleLength: row + 15.4, femaleWidth: FEMALE_WIDTH, maleHeight: MALE_HEIGHT,
      femaleHeight: FEMALE_HEIGHT, magnetDiameter: 4.05, magnetOffset: row / 2 + 4.25, standoff,
      pairs: pogoPairs.map((p) => p.id), pinNets: pogoPairs.map((p) => p.net), used: true,
    }],
    components: [], nets: [], threading: [], verification: { ok: true, nets: [], shorts: [], messages: [] },
    stats: { seconds: 0, gap: null, objective: 0, notes: [] },
  };
  return { faces, joints, components: [], result, colors: { SIG: "#16a34a" } };
}
