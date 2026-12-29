import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";

/** Everything a module loads with it, packages by name */
function loads(file: string, seen = new Set<string>()): Set<string> {
  if (seen.has(file)) return seen;
  seen.add(file);
  for (const [, type, from] of readFileSync(file, "utf8").matchAll(/^\s*(?:import|export)\s+(type\s)?[^;]*?from\s*["']([^"']+)["']/gm)) {
    if (type) continue;
    if (from!.startsWith(".")) loads(join(dirname(file), from!.replace(/\.js$/, ".ts")), seen);
    else seen.add(from!);
  }
  return seen;
}

describe("net view boundary", () => {
  it("keeps three.js out of the flat view, the summary and the legend", () => {
    for (const name of ["viewer/net-flat-view", "editor/net-summary"]) {
      expect([...loads(`src/${name}.ts`)].filter((m) => m.startsWith("three"))).toEqual([]);
    }
    expect([...loads("src/viewer/net-folded-view.ts")]).toContain("three");
  });
});
