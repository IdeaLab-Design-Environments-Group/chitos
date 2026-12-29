import { describe, expect, it } from "vitest";
import { between, middleOf, offsetBy, sidesOf, signedDistance } from "../../src/geometry/outline.js";
import type { Vec2 } from "../../src/schema/route-result.js";

const square: Vec2[] = [[0, 0], [10, 0], [10, 10], [0, 10]];

describe("geometry/outline", () => {
  it("lists the sides of a closed outline, the last back to the start", () => {
    expect(sidesOf(["a", "b", "c"])).toEqual([["a", "b"], ["b", "c"], ["c", "a"]]);
    expect(sidesOf([])).toEqual([]);
  });

  it("finds points between, beside and in the middle of others", () => {
    expect(between([0, 0], [10, 20], 0.25)).toEqual([2.5, 5]);
    expect(offsetBy([1, 1], [0, 1], 3, 2)).toEqual([-1, 4]);
    expect(middleOf(square)).toEqual([5, 5]);
  });

  it.each<[string, Vec2, readonly Vec2[], number]>([
    ["inside", [4, 5], square, -4],
    ["on a side", [10, 5], square, 0],
    ["beside a side", [12, 5], square, 2],
    ["off a corner", [13, 14], square, 5],
    ["in a notch", [6, 6], [[0, 0], [10, 0], [10, 4], [4, 4], [4, 10], [0, 10]], 2],
    ["beside a line", [5, 3], [[0, 0], [10, 0]], 3],
    ["away from a single point", [3, 4], [[0, 0]], 5],
  ])("measures from a point %s", (_where, point, outline, distance) => {
    expect(signedDistance(point, outline)).toBeCloseTo(distance, 12);
  });
});
