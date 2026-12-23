import { describe, expect, it } from "vitest";
import { FAB_NAMES } from "../../../src/model/fab-library.js";
import { catalog } from "../../../src/view/part-catalog.js";

describe("catalog", () => {
  it("has every part of the library on one shelf, after the ones used often", () => {
    const [often, ...shelves] = catalog();
    expect(often!.label).toBe("Often used");
    expect(often!.parts.every((p) => p.blocked === null)).toBe(true);
    expect(shelves.flatMap((s) => s.parts.map((p) => p.name)).sort()).toEqual([...FAB_NAMES].sort());
  });

  it("puts parts that cannot be wired last on their shelf, with the reason", () => {
    for (const { parts } of catalog().slice(1)) {
      const blocked = parts.map((p) => p.blocked !== null);
      expect(blocked).toEqual([...blocked].sort((a, b) => Number(a) - Number(b)));
    }
    expect(catalog().flatMap((s) => s.parts).some((p) => p.blocked)).toBe(true);
  });

  it("finds parts that have every word, in the name or the note", () => {
    const names = catalog("LED 1206").flatMap((s) => s.parts.map((p) => p.name));
    expect(names).toContain("LED_1206");
    expect(names).not.toContain("R_1206");
    expect(catalog("no such part")).toEqual([]);
  });
});
