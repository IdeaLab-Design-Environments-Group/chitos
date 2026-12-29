import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve, dirname, sep } from "node:path";

const SRC = resolve(__dirname, "../../src");

/** All .ts, .cpp and .hpp files under src/, absolute paths. */
function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (/\.(ts|cpp|hpp)$/.test(name)) out.push(full);
  }
  return out;
}

/** Every #include "x", relative to src/ */
const includes = (source: string): string[] => [...source.matchAll(/^#include "([^"]+)"/gm)].map((m) => m[1]!);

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
    if (!file.endsWith(".ts")) {
      for (const spec of includes(source)) edges.push({ file, spec, resolved: spec });
      continue;
    }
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

/** Each section imports only itself and those before it, in both languages */
const SECTIONS = ["base", "schema", "geometry", "mesh", "parts", "design", "routing", "threading", "fabrication", "engine", "ui", "viewer", "editor", "app"];

const sectionOf = (path: string): string => path.split("/")[0]!;

/** The modules of the app that may cut meshes and call the core */
const WIRING = ["app/main.ts", "app/design-controller.ts"];

const isThree = (spec: string): boolean => spec === "three" || spec.startsWith("three/");

/** The 3D views, all loaded on demand */
const THREE_D = ["net-cable-mesh", "net-model", "net-stage", "part-models", "solid-stance", "threading-anim"].map((name) => `viewer/${name}.ts`);

/** Real imports only, type imports are erased */
const importsOf = (file: string): string[] =>
  [...readFileSync(join(SRC, file), "utf8").matchAll(/^\s*import\s+(?!type\s)[^;]*?from\s*["']([^"']+)["']/gm)].map((m) => m[1]!);

describe("architecture: import boundaries", () => {
  it("every source file is in a known section", () => {
    expect(readdirSync(SRC).sort()).toEqual([...SECTIONS].sort());
  });

  it.each(SECTIONS)("%s/ imports no later section", (section) => {
    const later = SECTIONS.slice(SECTIONS.indexOf(section) + 1);
    expect(violations((e) => sectionOf(e.file) === section && e.resolved !== null && later.includes(sectionOf(e.resolved)))).toEqual([]);
  });

  it("every C++ include names a file by its section", () => {
    expect(violations((e) => !e.file.endsWith(".ts") && !SECTIONS.includes(sectionOf(e.spec)))).toEqual([]);
  });

  it("screens neither cut meshes nor call the core", () => {
    const screens = ["ui", "viewer", "editor", "app"];
    expect(violations((e) => screens.includes(sectionOf(e.file)) && !WIRING.includes(e.file) && /^(mesh|engine)\//.test(e.resolved ?? ""))).toEqual([]);
  });

  it("base/ imports no package", () => {
    expect(violations((e) => e.file.startsWith("base/") && e.resolved === null)).toEqual([]);
  });

  it("three.js stays inside the 3D views", () => {
    expect(violations((e) => isThree(e.spec) && !THREE_D.includes(e.file) && importsOf(e.file).includes(e.spec))).toEqual([]);
  });

  it("the folded net and the threading are fetched only on demand", () => {
    const eager = edges.filter((e) => !/^viewer\/(net-folded|threading)-view\.ts$/.test(e.file) && /(net-folded|threading)-view/.test(e.spec) && importsOf(e.file).includes(e.spec));
    expect(eager).toEqual([]);
    for (const user of ["editor/design-folded.ts", "app/design-simulate.ts"]) {
      expect(readFileSync(join(SRC, user), "utf8")).toMatch(/import\(["']\.\.\/viewer\/net-folded-view/);
    }
  });
});
