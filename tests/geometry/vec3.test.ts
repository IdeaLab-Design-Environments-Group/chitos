import { describe, expect, it } from "vitest";
import { cross, distance, dot, hypot, length, lerp, normalize, scale, sub, type Vec3 } from "../../src/geometry/vec3.js";

const at = (x: number, y: number, z: number): Vec3 => ({ x, y, z });

describe("Vec3 operations", () => {
  it("handles arithmetic, products, lengths, and zero normalization", () => {
    expect(sub(at(4, 5, 6), at(1, 2, 3))).toEqual(at(3, 3, 3));
    expect(scale(at(1, -2, 3), 2)).toEqual(at(2, -4, 6));
    expect(lerp(at(1, 2, 3), at(3, 6, 3), 0.25)).toEqual(at(1.5, 3, 3));
    expect(dot(at(1, 2, 3), at(4, 5, 6))).toBe(32);
    expect(cross(at(1, 0, 0), at(0, 1, 0))).toEqual(at(0, 0, 1));
    expect(length(at(3, 4, 0))).toBe(5);
    expect(distance(at(0, 0, 0), at(3, 4, 0))).toBe(5);
    expect(normalize(at(0, 0, 0))).toEqual(at(0, 0, 0));
  });

  it("rounds a length as Math.hypot does, to the last bit", () => {
    let seed = 1;
    const next = (): number => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32 - 0.5) * 10 ** (seed % 5);
    for (let i = 0; i < 20000; i++) {
      const [x, y, z] = [next(), next(), next()];
      expect(Object.is(hypot(x, y, z), Math.hypot(x, y, z)) && Object.is(hypot(x, y), Math.hypot(x, y))).toBe(true);
    }
    expect([hypot(0, 0), hypot(0, 0, 0), hypot(NaN, 1)]).toEqual([0, 0, NaN]);
  });
});
