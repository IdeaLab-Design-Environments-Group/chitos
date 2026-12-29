import { describe, expect, it } from "vitest";
import { addPart, assignPad, movePart, newDesign, setJointPins } from "../../src/design/design-commands.js";
import { fitJointPins, partProblems, pinChoices, pinsOf, routeBlocker } from "../../src/design/design-checks.js";
import type { Joint, Tile } from "../../src/schema/route-result.js";

const faces = [{ id: 0, flat: [[0, 0], [50, 0], [50, 50], [0, 50]] }] as unknown as Tile[];
const joint = (maxPins: number) => ({ maxPins }) as Joint;
const empty = newDesign("t", []);
const led = { footprint: "LED_1206", tile: 0, rot: 0 };
const pair = addPart(addPart(empty, { ...led, pos: [10, 10] }), { ...led, pos: [30, 10] });
const wired = assignPad(assignPad(pair, "D1", "1", "GND"), "D2", "1", "GND");

describe("partProblems", () => {
  it("is empty when every part has its place", () => {
    expect(partProblems(wired, faces).size).toBe(0);
  });

  it("says what is wrong with each part", () => {
    const crowded = movePart(movePart(addPart(pair, { ...led, footprint: "QFN-32_EP_5x5_Pitch0.5mm", pos: [30, 40] }), "D1", 0, [31, 10]), "D2", 0, [30, 10]);
    expect([...partProblems(crowded, faces)]).toEqual([
      ["D1", "overlaps D2"],
      ["D2", "overlaps D1"],
      ["U1", expect.stringMatching(/^pads 1 and 2 are 0\.50 mm apart/)],
    ]);
    expect(partProblems(movePart(pair, "D1", 0, [0, 0]), faces).get("D1")).toBe("off the tile");
    expect(partProblems(movePart(pair, "D1", 7, [10, 10]), faces).get("D1")).toBe("there is no tile 7");
  });
});

it("looks at the parts again after an edit and on other tiles", () => {
  expect(partProblems(pair, faces).size).toBe(0);
  expect([...partProblems(movePart(pair, "D1", 0, [31, 10]), faces).keys()]).toEqual(["D1", "D2"]);
  expect([...partProblems(pair, []).values()]).toEqual(["there is no tile 0", "there is no tile 0"]);
  expect(partProblems(pair, faces).size).toBe(0);
});

describe("routeBlocker", () => {
  it("asks for parts, then for a net between them", () => {
    expect(routeBlocker(empty, faces)).toBe("There are no parts yet.");
    expect(routeBlocker(pair, faces)).toBe("No two pads are on the same net yet.");
    expect(routeBlocker(assignPad(pair, "D1", "1", "GND"), faces)).toBe("No two pads are on the same net yet.");
    expect(routeBlocker(wired, faces)).toBeNull();
  });

  it("counts every pad that shares a name", () => {
    const button = assignPad(addPart(empty, { footprint: "Button_Omron_B3SN_6.0x6.0mm", tile: 0, pos: [25, 25], rot: 0 }), "SW1", "1", "GND");
    expect(routeBlocker(button, faces)).toBeNull();
  });

  it("names the parts in the way", () => {
    expect(routeBlocker(movePart(wired, "D1", 0, [0, 0]), faces)).toBe("D1 is off the tile.");
    expect(routeBlocker(movePart(wired, "D1", 0, [31, 10]), faces)).toBe("D1 overlaps D2.");
  });
});

describe("joint pins", () => {
  it("offers 2 pins up to the largest connector that fits", () => {
    expect([5, 3, 2, 1, 0].map((n) => pinChoices(joint(n)))).toEqual([[2, 3, 4, 5], [2, 3], [2], [], []]);
  });

  it("is automatic until chosen", () => {
    expect(pinsOf(setJointPins(empty, 0, 4), 0)).toBe(4);
    expect(pinsOf(empty, 0)).toBeNull();
    expect(pinsOf(setJointPins(empty, 1, 4), 0)).toBeNull();
  });

  it("lowers choices that no longer fit, and drops one where nothing fits", () => {
    const chosen = setJointPins(setJointPins(setJointPins(empty, 0, 5), 1, 3), 2, 4);
    expect(fitJointPins(chosen, [joint(5), joint(2), joint(0)]).jointPins).toEqual([5, 2, null]);
    expect(fitJointPins(chosen, [joint(5), joint(5), joint(5)])).toBe(chosen);
    expect(fitJointPins(chosen, [joint(5)]).jointPins).toEqual([5]);
    const last = setJointPins(empty, 1, 4);
    expect(fitJointPins(last, [joint(3), joint(3)]).jointPins).toEqual([null, 3]);
  });
});
