import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join, posix, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const REPO = resolve(__dirname, "../..");
const SRC = join(REPO, "src");

/** Each section imports only itself and those before it, in both languages */
const SECTIONS = ["base", "schema", "geometry", "mesh", "parts", "design", "routing", "threading", "fabrication", "engine", "ui", "viewer", "editor", "app"];

/** The modules of the app that may cut meshes and call the core */
const WIRING = ["app/main.ts", "app/design-controller.ts"];

/** The 3D views, all loaded on demand */
const THREE_D = ["net-cable-mesh", "net-model", "net-stage", "part-models", "solid-stance", "threading-anim"].map((name) => `viewer/${name}.ts`);

const LINE_LIMIT = 1200;

/** Source text by path below src/ */
const sources = new Map(
  (readdirSync(SRC, { recursive: true }) as string[]).filter((file) => /\.(ts|cpp|hpp)$/.test(file)).map((file) => [file, readFileSync(join(SRC, file), "utf8")]),
);

interface Edge {
  file: string;
  spec: string;
  /** Path below src/ with its real extension, null for a package */
  target: string | null;
  /** types are erased, lazy ones are import() */
  kind: "static" | "type" | "lazy";
}

/** True for `type X` and for braces that hold nothing but types */
const onlyTypes = (clause: string): boolean => /^type\b/.test(clause) || /^\{(\s*type\s[^,}]+,?)+\s*\}$/.test(clause);

function edgesOf(file: string, source: string): Edge[] {
  if (!file.endsWith(".ts")) return [...source.matchAll(/^#include "([^"]+)"/gm)].map(([, spec]) => ({ file, spec: spec!, target: spec!, kind: "static" }));
  const edge = (spec: string, kind: Edge["kind"]): Edge => ({ file, spec, kind, target: spec.startsWith(".") ? posix.join(posix.dirname(file), spec).replace(/\.js$/, ".ts") : null });
  return [
    ...[...source.matchAll(/^\s*(?:import|export)\s([^;]*?)\sfrom\s+["']([^"']+)["']/gm)].map(([, clause, spec]) => edge(spec!, onlyTypes(clause!.trim()) ? "type" : "static")),
    ...[...source.matchAll(/^\s*import\s+["']([^"']+)["']/gm)].map(([, spec]) => edge(spec!, "static")),
    ...[...source.matchAll(/import\(\s*["']([^"']+)["']\s*\)/g)].map(([, spec]) => edge(spec!, "lazy")),
  ];
}

const edges = [...sources].flatMap(([file, source]) => edgesOf(file, source));
const sectionOf = (path: string): string => path.split("/")[0]!;
const breaking = (rule: (edge: Edge) => boolean): string[] => edges.filter(rule).map((edge) => `${edge.file} → ${edge.spec}`);

/** One import cycle through each file that closes one */
function cycles(graph: ReadonlyMap<string, readonly string[]>): string[] {
  const found: string[] = [];
  const done = new Set<string>();
  const visit = (file: string, path: readonly string[]): void => {
    if (path.includes(file)) found.push([...path.slice(path.indexOf(file)), file].join(" → "));
    if (path.includes(file) || done.has(file)) return;
    for (const next of graph.get(file) ?? []) visit(next, [...path, file]);
    done.add(file);
  };
  for (const file of graph.keys()) visit(file, []);
  return found;
}

describe("sections of src/", () => {
  it("reads every kind of import", () => {
    const source = 'import a, { type B } from "./a.js";\nimport { type C, type D } from "./c.js";\nimport type { E } from "../base/e.js";\nexport { f } from "three";\nimport "./g.css";\nvoid import("./h.js");\n';
    expect(edgesOf("ui/x.ts", source).map(({ target, kind }) => [target, kind])).toEqual([["ui/a.ts", "static"], ["ui/c.ts", "type"], ["base/e.ts", "type"], [null, "static"], ["ui/g.css", "static"], ["ui/h.ts", "lazy"]]);
  });

  it("are all known", () => {
    expect(readdirSync(SRC).sort()).toEqual([...SECTIONS].sort());
  });

  it.each(SECTIONS)("%s/ imports no later section", (section) => {
    const later = SECTIONS.slice(SECTIONS.indexOf(section) + 1);
    expect(breaking((e) => sectionOf(e.file) === section && e.target !== null && later.includes(sectionOf(e.target)))).toEqual([]);
  });

  it("are named in every C++ include", () => {
    expect(breaking((e) => !e.file.endsWith(".ts") && !SECTIONS.includes(sectionOf(e.spec)))).toEqual([]);
  });

  it("leave cutting meshes and calling the core to the wiring", () => {
    const screens = ["ui", "viewer", "editor", "app"];
    expect(breaking((e) => screens.includes(sectionOf(e.file)) && !WIRING.includes(e.file) && /^(mesh|engine)\//.test(e.target ?? ""))).toEqual([]);
  });

  it("base/ imports no package", () => {
    expect(breaking((e) => e.file.startsWith("base/") && e.target === null)).toEqual([]);
  });

  it("three.js stays inside the 3D views", () => {
    expect(breaking((e) => /^three(\/|$)/.test(e.spec) && e.kind === "static" && !THREE_D.includes(e.file))).toEqual([]);
  });

  it("the folded net and the threading are fetched only on demand", () => {
    const views = /^viewer\/(net-folded|threading)-view\.ts$/;
    expect(breaking((e) => views.test(e.target ?? "") && !views.test(e.file) && e.kind === "static")).toEqual([]);
    for (const user of ["editor/design-folded.ts", "app/design-simulate.ts"]) {
      expect(edges).toContainEqual(expect.objectContaining({ file: user, target: "viewer/net-folded-view.ts", kind: "lazy" }));
    }
  });
});

describe("files of src/", () => {
  it("import each other without cycles at runtime", () => {
    const graph = new Map([...sources.keys()].map((file) => [file, edges.filter((e) => e.file === file && e.kind === "static" && file.endsWith(".ts") && sources.has(e.target ?? "")).map((e) => e.target!)]));
    expect(cycles(graph)).toEqual([]);
    expect(cycles(new Map([["a", ["b"]], ["b", ["c"]], ["c", ["b"]]]))).toEqual(["b → c → b"]);
  });

  it(`have at most ${LINE_LIMIT} lines`, () => {
    expect([...sources].filter(([, source]) => source.trimEnd().split("\n").length > LINE_LIMIT).map(([file]) => file)).toEqual([]);
  });

  it("read the generated part table only through fab-library.ts", () => {
    expect([...sources].filter(([, source]) => /from\s+["'][^"']*\.generated\.json["']/.test(source)).map(([file]) => file)).toEqual(["parts/fab-library.ts"]);
  });

  it("have no tracked iCloud duplicates, nor have the tests", () => {
    const tracked = execFileSync("git", ["ls-files", "src", "tests"], { cwd: REPO, encoding: "utf8" }).split("\n");
    expect(tracked.filter((file) => / \d+\.(tsx?|cpp|hpp)$/.test(file))).toEqual([]);
  });
});
