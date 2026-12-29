import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, relative, resolve, dirname, sep } from "node:path";

const SRC = resolve(__dirname, "../../src");
const REPO = resolve(__dirname, "../..");

/** All files under src/ in one of the languages, absolute paths. */
function walk(dir: string, languages = /\.ts$/): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walk(full, languages));
    else if (languages.test(name)) out.push(full);
  }
  return out;
}

/** src-relative posix key with .ts extension, the node id here */
function srcKey(abs: string): string {
  return relative(SRC, abs).split(sep).join("/");
}

/** Relative imports that survive to runtime. Type-only imports are erased, so they can't form cycles */
function runtimeImports(abs: string, source: string): string[] {
  const out: string[] = [];
  const re = /(?:^|\n)\s*import\s+([^;]*?)\s+from\s+["']([^"']+)["']/g;
  for (let m = re.exec(source); m; m = re.exec(source)) {
    const clause = m[1].trim();
    const spec = m[2];
    if (!spec.startsWith(".")) continue;
    if (/^type\b/.test(clause)) continue;
    const braces = clause.match(/\{([\s\S]*)\}/);
    if (braces) {
      const before = clause.slice(0, clause.indexOf("{")).replace(/,\s*$/, "").trim();
      const named = braces[1]
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      // no default or namespace binding and every named specifier is type-only
      if (before === "" && named.length > 0 && named.every((n) => /^type\s/.test(n))) continue;
    }
    const target = resolve(dirname(abs), spec);
    out.push(srcKey(target).replace(/\.js$/, ".ts"));
  }
  return out;
}

/** File to runtime imports, only edges to files that exist */
function runtimeGraph(): Map<string, string[]> {
  const files = walk(SRC);
  const known = new Set(files.map(srcKey));
  const graph = new Map<string, string[]>();
  for (const abs of files) {
    const deps = runtimeImports(abs, readFileSync(abs, "utf8")).filter((d) => known.has(d));
    graph.set(srcKey(abs), deps);
  }
  return graph;
}

/** Every simple cycle once: one DFS per start node over nodes sorting at or after it */
function findCycles(graph: Map<string, string[]>): string[][] {
  const nodes = [...graph.keys()].sort();
  const cycles: string[][] = [];
  for (const start of nodes) {
    const path: string[] = [];
    const onPath = new Set<string>();
    const visit = (node: string): void => {
      path.push(node);
      onPath.add(node);
      for (const next of graph.get(node) ?? []) {
        if (next === start) cycles.push([...path]);
        else if (next > start && !onPath.has(next)) visit(next);
      }
      path.pop();
      onPath.delete(node);
    };
    visit(start);
  }
  return cycles;
}

const LINE_LIMIT = 1200;

/** wc -l semantics: a trailing newline does not open a new line. */
function lineCount(source: string): number {
  return source.split("\n").length - (source.endsWith("\n") ? 1 : 0);
}

describe("architecture: module health", () => {
  it("src/ has no runtime import cycles", () => {
    const cycles = findCycles(runtimeGraph());
    expect(cycles.map((c) => `${c.join(" → ")} → ${c[0]}`)).toEqual([]);
  });

  it(`no src file is over ${LINE_LIMIT} lines`, () => {
    const long = walk(SRC, /\.(ts|cpp|hpp)$/).filter((abs) => lineCount(readFileSync(abs, "utf8")) > LINE_LIMIT).map(srcKey);
    expect(long).toEqual([]);
  });

  it("only fab-library.ts reads the generated part table", () => {
    const readers = walk(SRC).filter((abs) => /from\s+["'][^"']*\.generated\.json["']/.test(readFileSync(abs, "utf8"))).map(srcKey);
    expect(readers).toEqual(["parts/fab-library.ts"]);
  });

  it("no iCloud conflict duplicates are tracked under src/ or tests/", () => {
    const tracked = execFileSync("git", ["ls-files", "src", "tests"], { cwd: REPO, encoding: "utf8" }).split("\n");
    expect(tracked.filter((f) => / \d+\.(tsx?|cpp|hpp)$/.test(f))).toEqual([]);
  });
});
