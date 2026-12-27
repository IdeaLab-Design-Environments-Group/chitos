/** Hand-made net: an L-shaped tile, open sides, a valley fold and a second sheet. */
import type { NetScene } from "../../../src/model/net-scene.js";
import type {
  CableSegment, Joint, Mat3, RoutedComponent, RouteResult, ThreadStep, Tile, TileSide, Vec2, Vec3,
} from "../../../src/model/route-result.js";

const OPEN: TileSide = { kind: "boundary", partnerFace: -1, partnerSide: -1, gap: 0.8 };
const side = (kind: "hinge" | "seam", partnerFace: number, partnerSide: number, gap = 0.8): TileSide =>
  ({ kind, partnerFace, partnerSide, gap });

function tile(
  id: number, sheet: number, parent: number, flat: Vec2[], plate: Vec2[], place: (p: Vec2) => Vec3,
  rotation: Mat3, sides: TileSide[], hinge: Tile["hinge"] = null,
): Tile {
  return { id, sheet, parent, flat, plate, folded: flat.map(place), rotation, offset: place([0, 0]), sides, hinge };
}

const tiles: Tile[] = [
  tile(0, 0, -1, [[0, 0], [60, 0], [60, 30], [30, 30], [30, 60], [0, 60]],
    [[0.8, 0.8], [59.2, 0.8], [59.2, 29.2], [29.2, 29.2], [29.2, 59.2], [0.8, 59.2]], ([x, y]) => [x, y, 0],
    [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
    [side("hinge", 1, 2), side("seam", 2, 3), OPEN, OPEN, OPEN, OPEN]),
  tile(1, 0, 0, [[0, -30], [60, -30], [60, 0], [0, 0]], [[0.8, -29.2], [59.2, -29.2], [59.2, -0.8], [0.8, -0.8]], ([x, y]) => [x, 0, y],
    [[1, 0, 0], [0, 0, -1], [0, 1, 0]],
    [OPEN, OPEN, side("hinge", 0, 0), OPEN], { side: 2, a: [60, 0], b: [0, 0], foldAngle: -Math.PI / 2 }),
  tile(2, 1, -1, [[80, 0], [110, 0], [110, 30], [80, 30]], [[80.8, 0.8], [108.5, 0.8], [108.5, 29.2], [80.8, 29.2]], ([x, y]) => [60, y, 80 - x],
    [[0, 0, 1], [0, 1, 0], [-1, 0, 0]],
    [OPEN, side("hinge", 3, 3, 1.5), OPEN, side("seam", 0, 1)]),
  tile(3, 1, 2, [[110, 0], [140, 0], [140, 30], [110, 30]], [[111.5, 0.8], [139.2, 0.8], [139.2, 29.2], [111.5, 29.2]], ([x, y]) => [x - 50, y, -30],
    [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
    [OPEN, OPEN, OPEN, side("hinge", 2, 1, 1.5)], { side: 3, a: [110, 30], b: [110, 0], foldAngle: Math.PI / 2 }),
];

const joints: Joint[] = [
  { id: 0, name: "seam 1", faceA: 0, sideA: 1, faceB: 2, sideB: 3, hinge: false, length: 30, dihedral: Math.PI / 2, maxPins: 3 },
  { id: 1, name: "hinge 1", faceA: 0, sideA: 0, faceB: 1, sideB: 2, hinge: true, length: 60, dihedral: Math.PI / 2, maxPins: 5 },
  { id: 2, name: "hinge 2", faceA: 2, sideA: 1, faceB: 3, sideB: 3, hinge: true, length: 30, dihedral: (3 * Math.PI) / 2, maxPins: 0 },
];

const components: RoutedComponent[] = [
  {
    id: "R1", footprint: "R_1206", face: 0, pos: [15, 45], axis: [1, 0], body: [5.2, 2.2], bodyCentre: [15, 45],
    pads: [
      { name: "1", net: "SIG", pos: [13.3, 45], size: [1.4, 1.7], round: false, side: "top" },
      { name: "2", net: "BUS", pos: [16.7, 45], size: [1.4, 1.7], round: false, side: "top" },
    ],
  },
  {
    id: "U1", footprint: "SOIC-4", face: 0, pos: [45, 15], axis: [0, 1], body: [7.4, 5.4], bodyCentre: [45, 15],
    pads: [
      { name: "1", net: "SIG", pos: [43.7, 12.3], size: [1.6, 0.8], round: false, side: "top" },
      { name: "2", net: "BUS", pos: [46.3, 12.3], size: [1.6, 0.8], round: false, side: "top" },
      { name: "3", net: null, pos: [46.3, 17.7], size: [1.6, 0.8], round: false, side: "top" },
      { name: "4", net: null, pos: [43.7, 17.7], size: [1.6, 0.8], round: false, side: "top" },
    ],
  },
  {
    id: "TP1", footprint: "Test_Point", face: 3, pos: [125, 15], axis: [1, 0], body: [4, 4], bodyCentre: [125, 15],
    pads: [{ name: "1", net: "BUS", pos: [125, 15], size: [3, 3], round: true, side: "top" }],
  },
];

const step = (action: ThreadStep["action"], label: string, pos: Vec2, on: ThreadStep["side"], length = 0): ThreadStep =>
  ({ action, label, at: { face: 0, pos }, side: on, length });
const run = (kind: CableSegment["kind"], a: Vec2, b: Vec2, on: CableSegment["side"]): CableSegment =>
  ({ kind, side: on, a: { face: 0, pos: a }, b: { face: 0, pos: b } });

// SIG goes under the tile through two holes, BUS crosses it there
const sig: Vec2[] = [[13.3, 45], [8, 38], [20, 12], [43.7, 12.3]];
const bus: Vec2[] = [[16.7, 45], [22, 38], [6, 20], [40, 5], [46.3, 12.3]];
const lengths = (path: Vec2[]): number[] => path.slice(1).map((p, i) => Math.hypot(p[0] - path[i]![0], p[1] - path[i]![1]));
const [s1, s2, s3] = lengths(sig) as [number, number, number];
const [b1, b2, b3, b4] = lengths(bus) as [number, number, number, number];

const result: RouteResult = {
  version: 2,
  params: { cableDiameter: 1.57, holeDiameter: 1.77 },
  faces: tiles,
  joints,
  holes: [
    { id: 0, face: 0, pos: sig[1]!, net: "SIG", through: true },
    { id: 1, face: 0, pos: sig[2]!, net: "SIG", through: true },
    { id: 2, face: 0, pos: bus[1]!, net: "BUS", through: true },
    { id: 3, face: 0, pos: bus[3]!, net: "BUS", through: true },
    { id: 4, face: 0, pos: [25, 52], net: null, through: false },
  ],
  pogoPairs: [],
  pogoConnectors: [],
  components,
  nets: [
    {
      name: "SIG", length: s1 + s2 + s3, holePaths: [[0, 1]],
      segments: [
        run("pad", sig[0]!, sig[1]!, "top"), run("through", sig[1]!, sig[1]!, null), run("run", sig[1]!, sig[2]!, "bottom"),
        run("through", sig[2]!, sig[2]!, null), run("pad", sig[2]!, sig[3]!, "top"),
      ],
    },
    {
      name: "BUS", length: b1 + b2 + b3 + b4, holePaths: [[2, 3]],
      segments: [
        run("pad", bus[0]!, bus[1]!, "top"), run("through", bus[1]!, bus[1]!, null), run("run", bus[1]!, bus[2]!, "bottom"),
        run("run", bus[2]!, bus[3]!, "bottom"), run("through", bus[3]!, bus[3]!, null), run("pad", bus[3]!, bus[4]!, "top"),
      ],
    },
  ],
  threading: [
    {
      net: "SIG",
      cables: [{
        length: s1 + s2 + s3,
        steps: [
          step("solder", "R1 SIG pad", sig[0]!, "top"), step("lay", "hole 0 (top)", sig[1]!, "top", s1),
          step("pass", "hole 0 (underside)", sig[1]!, null), step("lay", "hole 1 (underside)", sig[2]!, "bottom", s2),
          step("pass", "hole 1 (top)", sig[2]!, null), step("lay", "U1 SIG pad", sig[3]!, "top", s3),
          step("solder", "U1 SIG pad", sig[3]!, "top"),
        ],
      }],
    },
    {
      net: "BUS",
      cables: [{
        length: b1 + b2 + b3 + b4,
        steps: [
          step("solder", "R1 BUS pad", bus[0]!, "top"), step("lay", "hole 2 (top)", bus[1]!, "top", b1),
          step("pass", "hole 2 (underside)", bus[1]!, null), step("lay", "bend", bus[2]!, "bottom", b2),
          step("lay", "hole 3 (underside)", bus[3]!, "bottom", b3), step("pass", "hole 3 (top)", bus[3]!, null),
          step("lay", "U1 BUS pad", bus[4]!, "top", b4), step("solder", "U1 BUS pad", bus[4]!, "top"),
        ],
      }],
    },
  ],
  verification: {
    ok: false,
    nets: [
      { name: "SIG", terminals: 2, reached: 2, connected: true },
      { name: "BUS", terminals: 3, reached: 2, connected: false },
    ],
    shorts: [],
    messages: ["BUS: TP1 pad 1 is not reached"],
  },
  stats: { seconds: 1, gap: null, objective: 0, notes: [] },
};

const colors = { SIG: "#16a34a", BUS: "#9333ea" };

export const mixedUnrouted: NetScene = { faces: tiles, joints, components, result: null, colors };
export const mixedRouted: NetScene = { ...mixedUnrouted, result };
