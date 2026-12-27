import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { applyPose, foldPoses } from "../../../src/model/fold-pose.js";
import type { Tile, TileSet, Vec3 } from "../../../src/model/route-result.js";
import { mixedUnrouted } from "../fixtures/mixed-scene.js";

const read = (name: string): TileSet =>
  JSON.parse(readFileSync(new URL(`../fixtures/${name}-tiles.json`, import.meta.url), "utf8")) as TileSet;

const nets: [string, readonly Tile[]][] = [
  ["tetra", read("tetra").faces],
  ["cube", read("cube").faces],
  ["mixed", mixedUnrouted.faces],
];

function expectClose(a: Vec3, b: Vec3, tol = 1e-6): void {
  expect(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])).toBeLessThan(tol);
}

describe.each(nets)("foldPoses on the %s net", (_name, faces) => {
  it("lies flat at 0", () => {
    foldPoses(faces, 0).forEach((pose, i) => {
      for (const p of faces[i]!.flat) expectClose(applyPose(pose, p), [p[0], p[1], 0]);
    });
  });

  it("puts every corner on its folded corner at 1", () => {
    foldPoses(faces, 1).forEach((pose, i) => {
      faces[i]!.flat.forEach((p, k) => expectClose(applyPose(pose, p), faces[i]!.folded[k]!));
    });
  });

  it("keeps tiles rigid and hinges closed part way", () => {
    for (const t of [0.25, 0.6]) {
      const poses = foldPoses(faces, t);
      faces.forEach((f, i) => {
        const q = f.flat.map((p) => applyPose(poses[i]!, p));
        for (let k = 1; k < q.length; k++) {
          const flat = Math.hypot(f.flat[k]![0] - f.flat[0]![0], f.flat[k]![1] - f.flat[0]![1]);
          const now = Math.hypot(q[k]![0] - q[0]![0], q[k]![1] - q[0]![1], q[k]![2] - q[0]![2]);
          expect(now).toBeCloseTo(flat, 6);
        }
        if (!f.hinge) return;
        for (const p of [f.hinge.a, f.hinge.b]) expectClose(applyPose(poses[i]!, p), applyPose(poses[f.parent]!, p));
      });
    }
  });
});

describe("foldPoses", () => {
  it("does not need parents listed before their children", () => {
    const [a, b, c] = read("cube").faces as [Tile, Tile, Tile];
    const swapped: Tile[] = [{ ...b, id: 0, parent: 1 }, { ...a, id: 1 }, { ...c, id: 2, parent: 1 }];
    foldPoses(swapped, 1).forEach((pose, i) => expectClose(applyPose(pose, swapped[i]!.flat[0]!), swapped[i]!.folded[0]!));
  });

  it("moves a further sheet's root along with the fold", () => {
    const root = mixedUnrouted.faces[2]!;
    const mid = applyPose(foldPoses(mixedUnrouted.faces, 0.5)[2]!, [95, 15]);
    expectClose(mid, [77.5, 15, -7.5]);
    expect(root.parent).toBe(-1);
  });

  it("turns a root over by half a turn without breaking", () => {
    const flip: Tile = {
      id: 0, sheet: 1, parent: -1, flat: [[0, 0], [10, 0], [0, 10]], plate: [], folded: [[0, 0, 5], [10, 0, 5], [0, -10, 5]],
      rotation: [[1, 0, 0], [0, -1, 0], [0, 0, -1]], offset: [0, 0, 5], sides: [], hinge: null,
    };
    foldPoses([flip], 1).forEach((pose) => flip.flat.forEach((p, k) => expectClose(applyPose(pose, p), flip.folded[k]!)));
    const half = foldPoses([flip], 0.5)[0]!;
    const n = applyPose(half, [0, 0], 1).map((v, i) => v - applyPose(half, [0, 0])[i]!);
    expect(Math.hypot(...n)).toBeCloseTo(1, 9);
    expect(n[2]).toBeCloseTo(0, 9);
  });

  it("lifts a point along its tile's outer normal", () => {
    const pose = foldPoses(mixedUnrouted.faces, 1)[2]!;
    expectClose(applyPose(pose, [80, 0], 2), [62, 0, 0]);
  });
});
