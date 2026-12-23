import { describe, expect, it } from "vitest";
import { TILE_THICK } from "../../../src/model/cable-geometry.js";
import { tilesStl, tileSolids } from "../../../src/model/export-solid.js";
import { applyPose, foldPoses } from "../../../src/model/fold-pose.js";
import { insetPolygon, sideGaps, stadium } from "../../../src/model/net-outlines.js";
import type { NetScene } from "../../../src/model/net-scene.js";
import { area } from "../../../src/model/polygon.js";
import type { PogoConnector, Vec2, Vec3 } from "../../../src/model/route-result.js";
import { jointScene } from "../fixtures/joint-scene.js";
import { mixedRouted, mixedUnrouted } from "../fixtures/mixed-scene.js";
import { contains, leastArea, looseEdges, pointsUnderSurface, type Triangles, volume } from "../fixtures/solid-checks.js";
import { routedScene, tilesScene } from "../view/net-dom.js";
import { tailExits, tailScene } from "./tail-scene.js";

const RAD = Math.PI / 180;
const scenes: [string, NetScene][] = [
  ["tetra", routedScene("tetra")], ["cube", routedScene("cube")], ["mixed", mixedRouted], ["mixed, not routed", mixedUnrouted],
  ["bare cube", tilesScene("cube")],
  ...[50, 70, 90, 110, 135, 160].map((d): [string, NetScene] => [`${d} degree joint`, jointScene(d * RAD, 3)]),
];

/** Tile solids where they end up when folded */
function folded(scene: NetScene, t = 1): Triangles[] {
  const poses = foldPoses(scene.faces, t);
  return tileSolids(scene).map((solid, i) =>
    solid.map((corners) => corners.map(([x, y, z]) => applyPose(poses[i]!, [x, y], z)) as unknown as [Vec3, Vec3, Vec3]));
}

const boundsOf = (points: readonly Vec3[]): [Vec3, Vec3] =>
  [Math.min, Math.max].map((pick) => [0, 1, 2].map((k) => points.reduce((v, p) => pick(v, p[k]!), points[0]![k]!))) as unknown as [Vec3, Vec3];
const inBounds = ([low, high]: [Vec3, Vec3], p: Vec3): boolean => p.every((v, k) => v >= low[k]! && v <= high[k]!);

const plate = (scene: NetScene, i: number): number => area(insetPolygon(scene.faces[i]!.flat, sideGaps(scene.faces[i]!, scene.joints)));
/** A round hole drawn as 32 sides about the circle */
const drilled = (diameter: number): number => 32 * (diameter / 2) ** 2 * Math.tan(Math.PI / 32);

describe("tileSolids", () => {
  it.each(scenes)("closes every tile: %s", (_name, scene) => {
    const solids = tileSolids(scene);
    expect(solids).toHaveLength(scene.faces.length);
    for (const solid of solids) {
      expect(looseEdges(solid)).toEqual([]);
      expect(leastArea(solid)).toBeGreaterThan(0);
      expect(volume(solid)).toBeGreaterThan(0);
    }
  });

  it("fills a plain tile inside its gaps", () => {
    tileSolids(mixedUnrouted).forEach((solid, i) => expect(volume(solid)).toBeCloseTo(plate(mixedUnrouted, i) * TILE_THICK, 0));
    const [ell] = tileSolids(mixedUnrouted);
    expect(contains(ell!, [50, 50, 0.75])).toBe(false);
    expect(contains(ell!, [10, 50, 0.75])).toBe(true);
  });

  it("cuts every cable hole through at 1.77 mm", () => {
    const [ell] = tileSolids(mixedRouted);
    expect(volume(ell!)).toBeCloseTo((plate(mixedRouted, 0) - 4 * drilled(1.77)) * TILE_THICK, 0);
    for (const { pos: [x, y], through } of mixedRouted.result!.holes) {
      for (const z of [0.01, 0.75, 1.49]) expect(contains(ell!, [x, y, z])).toBe(!through);
      expect(contains(ell!, [x + 0.88, y, 0.75])).toBe(!through);
      expect(contains(ell!, [x + 0.9, y, 0.75])).toBe(true);
    }
  });

  it("cuts a hole for each solder tail of the connectors in use", () => {
    const scene = routedScene("tetra");
    const solids = tileSolids(scene);
    for (const c of scene.result!.pogoConnectors) for (const id of c.pairs) {
      const { pin, pad } = scene.result!.pogoPairs[id]!;
      for (const { face, pos } of [pin, pad]) expect(contains(solids[face]!, [pos[0], pos[1], 0.75])).toBe(!c.used);
    }
  });

  it.each(scenes)("keeps folded tiles out of each other: %s", (_name, scene) => {
    const solids = folded(scene);
    const boxes = solids.map((solid) => boundsOf(solid.flat()));
    solids.forEach((solid, i) => {
      const points = pointsUnderSurface(solid, 0.02, 4);
      solids.forEach((other, j) => {
        if (i !== j) expect(points.filter((p) => inBounds(boxes[j]!, p) && contains(other, p))).toEqual([]);
      });
    });
  });

  it("closes valleys of every angle without the tiles meeting", () => {
    for (const degrees of [190, 225, 270, 300]) {
      const [a, b] = folded(jointScene(degrees * RAD, 2, false)) as [Triangles, Triangles];
      expect(pointsUnderSurface(a, 0.02, 2).filter((p) => contains(b, p))).toEqual([]);
    }
  });
});

/** Points of a housing's middle section, `inset` in from its faces, in its female tile's frame */
function housingPoints(c: PogoConnector, half: "male" | "female", inset: number): [Vec2, number][] {
  const [length, width, near, far] = half === "male"
    ? [c.length, c.width, -c.standoff, -c.standoff - c.maleHeight]
    : [c.femaleLength, c.femaleWidth, c.femaleHeight - c.standoff, -c.standoff];
  const rim = stadium(c.female.pos, c.female.dir, length - 2 * inset, width - 2 * inset);
  return [near - inset, (near + far) / 2, far + inset].flatMap((z) => rim.map((p): [Vec2, number] => [p, z]));
}

describe("connector seats", () => {
  const seated: [string, NetScene][] = scenes.filter(([, s]) => s.result?.pogoConnectors.some((c) => c.used));

  it.each(seated)("leaves the room for both housings free: %s", (_name, scene) => {
    const solids = folded(scene);
    for (const c of scene.result!.pogoConnectors.filter((c) => c.used)) {
      const pad = scene.faces[c.female.face]!;
      for (const half of ["male", "female"] as const) for (const [p, z] of housingPoints(c, half, 0.03)) {
        for (const face of [c.male.face, c.female.face]) expect(contains(solids[face]!, applyPose(pad, p, z))).toBe(false);
      }
    }
  });

  it("backs a leaning male housing with a block behind each magnet", () => {
    for (const degrees of [50, 70, 80]) {
      const scene = jointScene(degrees * RAD, 3);
      const c = scene.result!.pogoConnectors[0]!;
      const male = folded(scene)[0]!;
      for (const end of [-1, 1]) {
        const at: Vec2 = [c.female.pos[0], c.female.pos[1] + end * c.magnetOffset];
        expect(contains(male, applyPose(scene.faces[1]!, at, -c.standoff - c.maleHeight - 0.03))).toBe(true);
      }
    }
  });

  it("leaves the middle of the block open for the solder tails", () => {
    const scene = jointScene(70 * RAD, 4);
    const c = scene.result!.pogoConnectors[0]!;
    const male = folded(scene)[0]!;
    for (const { pad } of scene.result!.pogoPairs) {
      for (const behind of [0.1, 0.8, 1.6]) {
        expect(contains(male, applyPose(scene.faces[1]!, pad.pos, -c.standoff - c.maleHeight - behind))).toBe(false);
      }
    }
  });

  it("props up the side of a male housing that leans the other way", () => {
    for (const degrees of [110, 135]) {
      const scene = jointScene(degrees * RAD, 2);
      const c = scene.result!.pogoConnectors[0]!;
      const male = folded(scene)[0]!;
      for (const end of [-1, 1]) {
        const side: Vec2 = [c.female.pos[0] - c.width / 2 - 0.03, c.female.pos[1] + end * 4];
        expect(contains(male, applyPose(scene.faces[1]!, side, -c.standoff - c.maleHeight / 2))).toBe(true);
      }
    }
  });

  it("leaves each male tail a clear way from its hole to the housing", () => {
    for (const degrees of [50, 70, 90]) {
      const scene = tailScene(degrees * RAD, 5);
      const [male] = tileSolids(scene);
      const exits = tailExits(scene);
      scene.result!.pogoPairs.forEach(({ pin: { pos: [x, y] } }, i) => {
        for (let z = 1.49; z > exits[i]![2]; z -= 0.2) expect(contains(male!, [x, y, z]), `${degrees} degrees at ${z}`).toBe(false);
      });
    }
  });

  // the hole is then under the housing, and the wire comes round its back edge
  it("leaves the wires room along the side of a male housing that leans the other way", () => {
    for (const degrees of [110, 135, 160]) {
      const scene = tailScene(degrees * RAD, 5);
      const c = scene.result!.pogoConnectors[0]!;
      const [male] = tileSolids(scene);
      for (const { pad: { pos: [x, y] } } of scene.result!.pogoPairs) for (let up = 0; up < 4; up += 0.4) {
        const beside = applyPose(scene.faces[1]!, [x - c.width / 2 - 0.2, y], -c.standoff - c.maleHeight + up);
        expect(contains(male!, beside), `${degrees} degrees, ${up} from the back`).toBe(false);
      }
    }
  });

  it("raises a female housing on a spacer with its tails free", () => {
    const scene = jointScene(135 * RAD, 2);
    const c = scene.result!.pogoConnectors[0]!;
    const height = c.standoff - c.femaleHeight;
    expect(height).toBeGreaterThan(1);
    const female = tileSolids(scene)[1]!;
    const [x, y] = c.female.pos;
    expect(contains(female, [x, y + c.magnetOffset, 0.02 - height])).toBe(true);
    expect(contains(female, [x, y + c.magnetOffset, -0.02 - height])).toBe(false);
    for (const { pad } of scene.result!.pogoPairs) expect(contains(female, [pad.pos[0], pad.pos[1], -height / 2])).toBe(false);
  });

  it("adds nothing under a housing that lies square on its tile", () => {
    const lowest = (solid: Triangles): number => Math.min(...solid.flat().map((p) => p[2]));
    expect(tileSolids(jointScene(90 * RAD)).map(lowest)).toEqual([0, 0]);
    expect(lowest(tileSolids(jointScene(70 * RAD))[0]!)).toBeCloseTo(-7.9 * Math.sin(70 * RAD), 1);
  });
});

describe("tilesStl", () => {
  const scene = jointScene(70 * RAD, 2);
  const bytes = tilesStl({ design: { name: "Solid lamp" }, scene });
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  it("is a binary STL of every triangle", () => {
    const count = view.getUint32(80, true);
    expect(count).toBe(tileSolids(scene).flat().length);
    expect(bytes.byteLength).toBe(84 + 50 * count);
    // a header that starts with "solid" is read as text by some programs
    expect(new TextDecoder().decode(bytes.slice(0, 80))).toMatch(/^chitos tiles, mm/);
  });

  it("lies on its outer faces, ready to print, and is still closed in 32-bit floats", () => {
    const corner = (at: number): Vec3 => [0, 4, 8].map((o) => view.getFloat32(at + o, true)) as unknown as Vec3;
    const triangles = Array.from({ length: view.getUint32(80, true) }, (_, i) => {
      const at = 84 + 50 * i;
      return { normal: corner(at), corners: [corner(at + 12), corner(at + 24), corner(at + 36)] as const };
    });
    const solid = triangles.map((t) => t.corners);
    expect(looseEdges(solid)).toEqual([]);
    expect(volume(solid)).toBeCloseTo(tileSolids(scene).reduce((sum, s) => sum + volume(s), 0), 3);
    const heights = solid.flat().map((p) => p[2]);
    expect(Math.min(...heights)).toBe(0);
    expect(Math.max(...heights)).toBeGreaterThan(TILE_THICK + 5);
    // under the bed face nothing but outer sides
    for (const { normal, corners } of triangles) if (corners.every((p) => p[2] === 0)) expect(normal[2]).toBe(-1);
  });
});
