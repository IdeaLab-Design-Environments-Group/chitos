import { describe, expect, it } from "vitest";
import { LabelRoom } from "../../src/fabrication/export-labels.js";
import type { Vec2 } from "../../src/schema/route-result.js";

const plate: Vec2[] = [[0, 0], [30, 0], [30, 20], [0, 20]];
const label = { text: "abcd", size: 2 };

describe("LabelRoom", () => {
  it("takes the first spot that is free", () => {
    const room = new LabelRoom(plate);
    room.block([[10, 10]], 1);
    expect(room.place({ ...label, spots: [[10, 10], [10, 14], [20, 10]] })).toEqual([10, 14]);
  });

  it("does not write over a name already placed", () => {
    const room = new LabelRoom(plate);
    expect(room.place({ ...label, spots: [[15, 10]] })).toEqual([15, 10]);
    expect(room.place({ ...label, spots: [[16, 10], [16, 13]] })).toEqual([16, 13]);
  });

  it("counts the length of the name and the way it reads", () => {
    const room = new LabelRoom(plate);
    room.block([[13, 10]], 0.5);
    const spots: Vec2[] = [[10, 10], [5, 10]];
    expect(room.place({ ...label, text: "abcdefgh", spots })).toEqual([5, 10]);
    const again = new LabelRoom(plate);
    again.block([[13, 10]], 0.5);
    expect(again.place({ ...label, text: "abcdefgh", spots, dir: [0, 1] })).toEqual([10, 10]);
  });

  it("stays on the tile and off the inside of a part", () => {
    const room = new LabelRoom(plate);
    room.block([[8, 4], [22, 4], [22, 16], [8, 16]]);
    expect(room.place({ ...label, spots: [[1, 10], [15, 10], [26, 10]] })).toEqual([26, 10]);
  });

  it("settles for the least crowded spot when none is free", () => {
    const room = new LabelRoom(plate);
    room.block([[15, 10]], 8);
    expect(room.place({ ...label, spots: [[15, 10], [15, 3]] })).toEqual([15, 3]);
  });

  it("finds the roomiest place on a tile", () => {
    const room = new LabelRoom(plate);
    room.block([[0, 0], [14, 0], [14, 20], [0, 20]]);
    const [x, y] = room.placeAnywhere(label);
    expect(x).toBeGreaterThan(18);
    expect(x).toBeLessThan(26);
    expect(Math.abs(y - 10)).toBeLessThan(6);
  });
});
