import { describe, expect, it } from "vitest";
import { NET_PALETTE, nextNetColour } from "../../../src/model/net-palette.js";

describe("nextNetColour", () => {
  it("gives the first colour not taken, whatever its case", () => {
    expect(nextNetColour([])).toBe(NET_PALETTE[0]);
    expect(nextNetColour([NET_PALETTE[0]!.toUpperCase(), NET_PALETTE[2]!])).toBe(NET_PALETTE[1]);
  });

  it("starts over once all are taken", () => {
    expect(NET_PALETTE).toContain(nextNetColour(NET_PALETTE));
  });
});
