import { describe, expect, it } from "vitest";
import type { ThreadStep } from "../../../src/model/route-result.js";
import { cableTitle, stepText } from "../../../src/model/threading-steps.js";

const step = (action: ThreadStep["action"], label: string, side: ThreadStep["side"] = null, length = 0): ThreadStep =>
  ({ action, label, at: { face: 0, pos: [0, 0] }, side, length });

describe("stepText", () => {
  it.each<[ThreadStep, string]>([
    [step("solder", "BT1 PWR pad", "top"), "Solder to BT1 PWR pad"],
    [step("solder", "BT1 GND pad", "bottom"), "Solder to BT1 GND pad from underneath"],
    [step("lay", "hole 4 (top)", "top", 7.44), "Lay on top to hole 4, 7.4 mm"],
    [step("lay", "hole 4 (underside)", "bottom", 3), "Lay underneath to hole 4, 3.0 mm"],
    [step("pass", "hole 4 (underside)"), "Pull through hole 4 to the underside"],
    [step("pass", "hole 4 (top)"), "Pull through hole 4 to the top"],
    [step("solder", "hinge 3 pin 2 (male)", "top"), "Solder to hinge 3 pin 2 (male)"],
    [step("end", "hole 9 (top)"), "Tie off at hole 9"],
  ])("puts a step in plain words", (s, text) => expect(stepText(s)).toBe(text));
});

describe("cableTitle", () => {
  it("names both ends", () => {
    expect(cableTitle({ length: 1, steps: [step("solder", "R1 SIG pad"), step("lay", "U1 SIG pad"), step("solder", "U1 SIG pad")] }))
      .toBe("R1 SIG pad to U1 SIG pad");
  });
});
