import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  bumpOver, cableLevels, cablePath, cableSizes, countCrossings, locate, pathLength, roundCorners, slicePath, stepMarks, wireShape,
} from "../../../src/model/cable-geometry.js";
import type { RouteResult, ThreadCable, ThreadStep, Vec2, Vec3 } from "../../../src/model/route-result.js";
import { mixedRouted } from "../fixtures/mixed-scene.js";

const read = (name: string): RouteResult =>
  JSON.parse(readFileSync(new URL(`../fixtures/${name}-result.json`, import.meta.url), "utf8")) as RouteResult;
const routed: [string, RouteResult][] = [["tetra", read("tetra")], ["cube", read("cube")], ["mixed", mixedRouted.result!]];

const step = (action: ThreadStep["action"], pos: Vec2, side: ThreadStep["side"] = null): ThreadStep =>
  ({ action, label: "", at: { face: 0, pos }, side, length: 0 });
const levels = { top: 2, bottom: -1 };
const stitched: ThreadCable = {
  length: 7,
  steps: [step("solder", [0, 0], "top"), step("lay", [3, 0], "top"), step("pass", [3, 0]), step("lay", [3, 4], "bottom"), step("solder", [3, 4], "bottom")],
};

describe("cableSizes and cableLevels", () => {
  it("reads the diameters the router used and rests the cable on the tile", () => {
    const sizes = cableSizes({ cableDiameter: 1.44, holeDiameter: 1.64 });
    expect(sizes).toEqual({ wireRadius: 0.72, holeRadius: 0.82 });
    expect(cableLevels(0.72).top).toBeCloseTo(1.5 + 0.72);
    expect(cableLevels(0.72).bottom).toBeCloseTo(-0.72);
  });
});

describe("cablePath", () => {
  it("lies on its side and drops straight through a hole", () => {
    expect(cablePath(stitched, levels)).toEqual([[0, 0, 2], [3, 0, 2], [3, 0, -1], [3, 4, -1]]);
  });

  it("starts underneath at a pad soldered from below", () => {
    const cable = { length: 1, steps: [step("solder", [1, 1], "bottom"), step("lay", [2, 1], "bottom")] };
    expect(cablePath(cable, levels)).toEqual([[1, 1, -1], [2, 1, -1]]);
  });

  it("goes down where it is when a run changes side without a hole", () => {
    const cable = { length: 1, steps: [step("solder", [1, 1], "top"), step("lay", [2, 1], "bottom")] };
    expect(cablePath(cable, levels)).toEqual([[1, 1, 2], [1, 1, -1], [2, 1, -1]]);
  });

  it("is empty for a cable without steps", () => {
    expect(cablePath({ length: 0, steps: [] }, levels)).toEqual([]);
  });

  it.each(routed)("covers every run of the %s result, each cable on one tile", (_name, result) => {
    const flat = { top: 0, bottom: 0 };
    for (const { net, cables } of result.threading) {
      const total = cables.reduce((sum, c) => sum + pathLength(cablePath(c, flat)), 0);
      expect(total).toBeCloseTo(result.nets.find((n) => n.name === net)!.length, 6);
      for (const c of cables) expect(new Set(c.steps.map((s) => s.at.face)).size).toBe(1);
    }
  });

  it.each(routed)("only ends cables of the %s result at a pogo pin, never runs them past one", (_name, result) => {
    const pins = result.pogoPairs.flatMap((p) => [p.pin, p.pad]);
    for (const { cables } of result.threading) for (const c of cables) {
      for (const s of c.steps.slice(1, -2)) {
        expect(pins.some((p) => p.face === s.at.face && Math.hypot(p.pos[0] - s.at.pos[0], p.pos[1] - s.at.pos[1]) < 0.3)).toBe(false);
      }
    }
  });
});

describe("stepMarks", () => {
  it("gives the length at which each step is reached", () => {
    stepMarks(stitched, levels, cablePath(stitched, levels)).forEach((mark, i) => expect(mark).toBeCloseTo([0, 3, 6, 10, 10][i]!));
  });

  it("follows a cable that is lifted over another", () => {
    const lifted = bumpOver(cablePath(stitched, levels), [[[2.9, 1.5, -1], [3.1, 1.5, -1]]], 0.1);
    const marks = stepMarks(stitched, levels, lifted);
    expect(pathLength(lifted)).toBeGreaterThan(10);
    expect(marks[2]).toBeCloseTo(6);
    expect(marks[4]).toBeCloseTo(pathLength(lifted));
  });
});

describe("slicePath", () => {
  const path: Vec3[] = [[0, 0, 0], [3, 0, 0], [3, 4, 0]];
  it("cuts a path between two lengths along it", () => {
    expect(slicePath(path, 0, 5)).toEqual([[0, 0, 0], [3, 0, 0], [3, 2, 0]]);
    expect(slicePath(path, 1, 5)).toEqual([[1, 0, 0], [3, 0, 0], [3, 2, 0]]);
    expect(slicePath(path, 3, 7)).toEqual([[3, 0, 0], [3, 4, 0]]);
  });
  it("stays inside the path", () => {
    expect(slicePath(path, 0, 99)).toEqual(path);
    expect(slicePath(path, 0, 0)).toEqual([[0, 0, 0]]);
    expect(slicePath([], 0, 1)).toEqual([]);
  });
});

describe("locate", () => {
  it("finds the cable and how far along it a running length falls", () => {
    expect(locate([4, 6], 0)).toEqual({ cable: 0, along: 0 });
    expect(locate([4, 6], 5)).toEqual({ cable: 1, along: 1 });
    expect(locate([4, 6], 50)).toEqual({ cable: 1, along: 6 });
    expect(locate([], 3)).toBeNull();
    // 0.1 + 0.2 - 0.1 falls short of 0.2
    expect(locate([0.1, 0.2, 5], 0.1 + 0.2)!.cable).toBe(2);
    expect(locate([0.7, 0.1, 5], 0.7 + 0.1)!.cable).toBe(2);
  });
});

describe("roundCorners", () => {
  const path: Vec3[] = [[0, 0, 0], [10, 0, 0], [10, 10, 0]];
  it("keeps the ends and straight paths", () => {
    const r = roundCorners(path, 1, 6);
    expect(r[0]).toEqual(path[0]);
    expect(r[r.length - 1]).toEqual(path[2]);
    expect(roundCorners([[0, 0, 0], [4, 0, 0], [9, 0, 0]], 1, 6)).toHaveLength(3);
  });
  it("replaces a corner by an arc within the radius of it", () => {
    const r = roundCorners(path, 1, 6);
    for (const p of r.slice(1, -1)) expect(Math.hypot(p[0] - 10, p[1], p[2])).toBeLessThanOrEqual(1 + 1e-9);
    expect(r).not.toContainEqual([10, 0, 0]);
  });
  it("shrinks the arc on short legs", () => {
    for (const p of roundCorners([[0, 0, 0], [0.4, 0, 0], [0.4, 5, 0]], 1, 6)) {
      expect(p[0]).toBeGreaterThanOrEqual(0);
      expect(p[0]).toBeLessThanOrEqual(0.4 + 1e-9);
    }
  });
});

/** Smallest distance between two polylines, sampled */
function gap(a: readonly Vec3[], b: readonly Vec3[]): number {
  const sample = (path: readonly Vec3[]): Vec3[] => {
    const length = pathLength(path);
    return Array.from({ length: 400 }, (_, i) => slicePath(path, 0, (length * (i + 1)) / 400).at(-1)!);
  };
  const [p, q] = [sample(a), sample(b)];
  return Math.min(...p.map((u) => Math.min(...q.map((v) => Math.hypot(u[0] - v[0], u[1] - v[1], u[2] - v[2])))));
}

describe("bumpOver", () => {
  const under: Vec3[][] = [[[10, -10, 2], [10, 10, 2]]];
  const radius = 0.8;

  it("clears the cable it crosses, on top and underneath", () => {
    const over = bumpOver([[0, 0, 2], [20, 0, 2]], under, radius);
    expect(Math.max(...over.map((p) => p[2]))).toBeCloseTo(2 + 2 * radius);
    expect(gap(over, under[0]!)).toBeGreaterThan(2 * radius - 0.05);
    const below = under[0]!.map(([x, y, z]): Vec3 => [x, y, -z]);
    const beneath = bumpOver([[0, 0, -2], [20, 0, -2]], [below], radius);
    expect(Math.min(...beneath.map((p) => p[2]))).toBeCloseTo(-2 - 2 * radius);
    expect(gap(beneath, below)).toBeGreaterThan(2 * radius - 0.05);
  });

  it("clears a cable it meets at a slant", () => {
    const over = bumpOver([[0, -10, 2], [20, 10, 2]], under, radius);
    expect(gap(over, under[0]!)).toBeGreaterThan(2 * radius - 0.05);
  });

  it("stays up between two close crossings and never doubles back", () => {
    const pair: Vec3[][] = [...under, [[12, -10, 2], [12, 10, 2]]];
    const over = bumpOver([[0, 0, 2], [20, 0, 2]], pair, radius);
    for (let i = 1; i < over.length; i++) expect(over[i]![0]).toBeGreaterThanOrEqual(over[i - 1]![0]);
    for (const cable of pair) expect(gap(over, cable)).toBeGreaterThan(2 * radius - 0.05);
  });

  it("goes over a cable that is itself lifted", () => {
    const second = bumpOver([[0, 0, 2], [20, 0, 2]], under, radius);
    const third = bumpOver([[4, -6, 2], [16, 6, 2]], [...under, second], radius);
    expect(gap(third, second)).toBeGreaterThan(2 * radius - 0.05);
  });

  it("leaves a cable alone when it crosses nothing on its side", () => {
    expect(bumpOver([[0, 5, 2], [8, 5, 2]], under, radius)).toEqual([[0, 5, 2], [8, 5, 2]]);
    expect(bumpOver([[0, 0, -2], [20, 0, -2]], under, radius)).toEqual([[0, 0, -2], [20, 0, -2]]);
  });
});

describe("wireShape", () => {
  it("does not lift a cable at a pad it shares with one already laid", () => {
    const at = (a: Vec2, b: Vec2): ThreadCable => ({ length: 1, steps: [step("solder", a, "top"), step("lay", b, "top")] });
    for (let i = 0; i < 500; i++) {
      const pad: Vec2 = [(i * 0.317) % 7.1, (i * 0.731) % 5.3];
      const first = wireShape(at([19.3, 14.1 + i * 0.01], pad), [], 0.785).path;
      expect(wireShape(at(pad, [-17.7, 13.3 - i * 0.02]), [first], 0.785).path).toHaveLength(2);
      expect(wireShape(at([-17.7, 13.3 - i * 0.02], pad), [first], 0.785).path).toHaveLength(2);
    }
  });

  it("strips both ends and brings the bare core down to the pads", () => {
    const { jacket, cores } = wireShape(stitched, [], 0.785);
    expect(jacket[0]![0]).toBeGreaterThan(0);
    expect(cores).toHaveLength(2);
    expect(cores[0]![0]).toEqual(jacket[0]);
    expect(cores[1]![0]).toEqual(jacket.at(-1));
    const [start, end] = cores.map((c) => c.at(-1)!) as [Vec3, Vec3];
    expect(start.slice(0, 2)).toEqual([0, 0]);
    expect(start[2]).toBeGreaterThan(1.5);
    expect(end.slice(0, 2)).toEqual([3, 4]);
    expect(end[2]).toBeCloseTo(1.5);
  });

  it("keeps some jacket on a very short cable", () => {
    const short = { length: 1, steps: [step("solder", [0, 0], "top"), step("lay", [1, 0], "top")] };
    expect(pathLength(wireShape(short, [], 0.785).jacket)).toBeGreaterThan(0.3);
  });
});

describe("countCrossings", () => {
  it("counts cables laid across each other on one side of one tile", () => {
    // BUS bends under the tile and passes SIG on both legs
    expect(countCrossings(mixedRouted.result!)).toBe(2);
  });
  it("does not count cables that meet at a pad", () => {
    const at = (a: Vec2, b: Vec2): ThreadCable => ({ length: 1, steps: [step("solder", a, "top"), step("lay", b, "top")] });
    const result = { ...mixedRouted.result!, threading: [{ net: "A", cables: [at([0, 0], [5, 0]), at([5, 0], [5, 5]), at([5, 0], [9, 0])] }] };
    expect(countCrossings(result)).toBe(0);
  });
});
