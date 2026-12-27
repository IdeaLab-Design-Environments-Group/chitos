import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve, dirname, sep } from "node:path";

const SRC = resolve(__dirname, "../../../src");

/** All .ts files under src/, as paths relative to src/ with forward slashes. */
function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (name.endsWith(".ts")) out.push(full);
  }
  return out;
}

/** Extract every module specifier: import/export ... from "x", await import("x"). */
function specifiers(source: string): string[] {
  const out: string[] = [];
  const fromRe = /(?:import|export)\s[^;]*?from\s+["']([^"']+)["']/g;
  const bareRe = /import\s+["']([^"']+)["']/g;
  const dynRe = /import\(\s*["']([^"']+)["']\s*\)/g;
  for (const re of [fromRe, bareRe, dynRe]) {
    for (let m = re.exec(source); m; m = re.exec(source)) out.push(m[1]);
  }
  return out;
}

interface ImportEdge {
  /** Importing file, relative to src/ (posix slashes). */
  file: string;
  /** Raw specifier as written. */
  spec: string;
  /** Specifier resolved to a src-relative path (posix), or null for bare/aliased imports. */
  resolved: string | null;
}

function collectEdges(): ImportEdge[] {
  const edges: ImportEdge[] = [];
  for (const abs of walk(SRC)) {
    const file = relative(SRC, abs).split(sep).join("/");
    const source = readFileSync(abs, "utf8");
    for (const spec of specifiers(source)) {
      let resolved: string | null = null;
      if (spec.startsWith(".")) {
        const target = resolve(dirname(abs), spec);
        resolved = relative(SRC, target).split(sep).join("/");
      }
      edges.push({ file, spec, resolved });
    }
  }
  return edges;
}

const edges = collectEdges();

const violations = (
  pred: (e: ImportEdge) => boolean,
): string[] => edges.filter(pred).map((e) => `${e.file} → ${e.spec}`);

/** What each layer may not import */
const FORBIDDEN: Record<string, readonly string[]> = {
  core: ["model", "pipeline", "services", "view", "controller"],
  model: ["pipeline", "services", "view", "controller"],
  pipeline: ["services", "view", "controller"],
  services: ["view", "controller"],
  view: ["pipeline", "services", "controller"],
};

const isThree = (spec: string): boolean => spec === "three" || spec.startsWith("three/");

/** The 3D views, all loaded on demand */
const THREE_D = ["net-cable-mesh", "net-model", "net-stage", "part-models", "solid-stance", "threading-anim"].map((name) => `view/${name}.ts`);

/** Real imports only, type imports are erased */
const importsOf = (file: string): string[] =>
  [...readFileSync(join(SRC, file), "utf8").matchAll(/^\s*import\s+(?!type\s)[^;]*?from\s*["']([^"']+)["']/gm)].map((m) => m[1]!);

describe("architecture: import boundaries", () => {
  it.each(Object.entries(FORBIDDEN))("%s/ imports no layer above it", (layer, above) => {
    expect(violations((e) => e.file.startsWith(`${layer}/`) && above.some((a) => e.resolved?.startsWith(`${a}/`)))).toEqual([]);
  });

  it("core/ imports no package", () => {
    expect(violations((e) => e.file.startsWith("core/") && e.resolved === null)).toEqual([]);
  });

  it("three.js stays inside the 3D views", () => {
    expect(violations((e) => isThree(e.spec) && !THREE_D.includes(e.file) && importsOf(e.file).includes(e.spec))).toEqual([]);
  });

  it("the folded net and the threading are fetched only on demand", () => {
    const eager = edges.filter((e) => !/^view\/(net-folded|threading)-view\.ts$/.test(e.file) && /(net-folded|threading)-view/.test(e.spec) && importsOf(e.file).includes(e.spec));
    expect(eager).toEqual([]);
    for (const user of ["view/design-folded.ts", "view/design-simulate.ts"]) {
      expect(readFileSync(join(SRC, user), "utf8")).toMatch(/import\(["']\.\/net-folded-view/);
    }
  });
});
