import { existsSync, readFileSync } from "node:fs";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { CIRCUIT_EXAMPLES } from "../../src/design/examples.js";
import { area } from "../../src/geometry/polygon.js";
import { hingeGapDepth } from "../../src/fabrication/printed-tile.js";
import type { TileSet, Vec2, Vec3 } from "../../src/schema/route-result.js";
import { importMesh } from "../../src/mesh/mesh-import.js";
import type { CoreFactory, CoreModule } from "../../src/engine/core-module.js";
import { type MadeTiles, makeTiles } from "../../src/engine/make-tiles.js";

const CORE = new URL("../../public/core/chitos.mjs", import.meta.url);
const LONGEST_EDGE = 70;

/** Sheets as the kiri app lays out the examples, points in the units of the file */
interface KiriSheet {
  flat: Vec2[];
  solid: Vec3[];
  faces: number[][];
  edges: { ends: [number, number]; faces: number[]; fold: number }[];
}
const KIRI = JSON.parse(readFileSync(new URL("../fixtures/kiri-sheets.json", import.meta.url), "utf8")) as Record<string, KiriSheet>;

/** An edge of the sheet and where its ends are on the solid */
interface Edge {
  kind: "hinge" | "cut";
  flat: [Vec2, Vec2];
  solid: [Vec3, Vec3];
  /** Depths of the gap of kiri's 3D-printed tiles on both sides of a hinge */
  gaps: number[];
}

const minus = <P extends Vec2 | Vec3>(p: P, q: P): P => p.map((v, k) => v - q[k]!) as unknown as P;
const times = <P extends Vec2 | Vec3>(p: P, k: number): P => p.map((v) => v * k) as unknown as P;
const apart = (p: readonly number[], q: readonly number[]): number => Math.hypot(...p.map((v, k) => v - q[k]!));
const lowest = (edges: readonly Edge[]): Vec2 => [0, 1].map((k) => Math.min(...edges.flatMap((e) => e.flat.map((p) => p[k]!)))) as unknown as Vec2;

/** Volume inside, negative for a solid seen from inside */
function volume(polygons: readonly (readonly Vec3[])[]): number {
  return polygons.reduce((sum, [a, ...rest]) => sum + rest.slice(1).reduce((part, c, i) => {
    const b = rest[i]!;
    return part + a![0] * (b[1] * c[2] - b[2] * c[1]) + a![1] * (b[2] * c[0] - b[0] * c[2]) + a![2] * (b[0] * c[1] - b[1] * c[0]);
  }, 0), 0) / 6;
}

/** As `tilePinch` in kiri's electronics.ts has it */
const kirisGap = (face: readonly Vec2[]): number =>
  0.16 * 2 * ((2 * area(face)) / face.reduce((sum, p, i) => sum + apart(p, face[(i + 1) % face.length]!), 0));

function kirisSheet(slug: string): { edges: Edge[]; area: number } {
  const { flat, solid, faces, edges } = KIRI[slug]!;
  const ringOf = (f: number): Vec2[] => faces[f]!.map((v) => flat[v]!);
  return {
    edges: edges.flatMap(({ ends: [a, b], faces: beside, fold }): Edge[] => {
      if (beside.length === 2 && Math.abs(fold) < 1e-4) return [];
      const gaps = beside.length === 2 ? beside.map((f) => kirisGap(ringOf(f))) : [];
      return [{ kind: beside.length === 2 ? "hinge" : "cut", flat: [flat[a]!, flat[b]!], solid: [solid[a]!, solid[b]!], gaps }];
    }),
    area: faces.reduce((sum, _, f) => sum + area(ringOf(f)), 0),
  };
}

const ourEdges = ({ faces }: TileSet): Edge[] => faces.flatMap(({ id, flat, folded, sides }) => sides.flatMap(({ kind, partnerFace }, k): Edge[] => {
  if (kind === "hinge" && partnerFace < id) return [];
  const next = (k + 1) % flat.length;
  const other = kind === "hinge" ? faces.find((f) => f.id === partnerFace)! : null;
  const gaps = other ? [hingeGapDepth(flat, k), hingeGapDepth(other.flat, other.sides.findIndex((s) => s.kind === "hinge" && s.partnerFace === id))] : [];
  return [{ kind: kind === "hinge" ? "hinge" : "cut", flat: [flat[k]!, flat[next]!], solid: [folded[k]!, folded[next]!], gaps }];
}));

describe.skipIf(!existsSync(CORE))("a tile set, made with the core that `npm run wasm` builds", () => {
  let core: CoreModule;
  beforeAll(async () => {
    const { default: create } = (await import(/* @vite-ignore */ CORE.href)) as { default: CoreFactory };
    core = await create();
  });

  const tilesOf = async (file: string, maxTiles = 12) => {
    const bytes = new Uint8Array(readFileSync(new URL(`../../public/examples/models/${file}`, import.meta.url)));
    const mesh = await importMesh(file, bytes);
    const made = JSON.parse(makeTiles(core, JSON.stringify({ mesh, longestEdge: LONGEST_EDGE, maxTiles }))) as MadeTiles;
    return { mesh, tiles: made.tiles, pattern: made.pattern };
  };

  afterEach(() => { vi.restoreAllMocks(); });

  it("needs no more plans for the fine lamp base however fast the machine is", { timeout: 30_000 }, async () => {
    const usual = await tilesOf("desk-lamp-base.stl", 120);
    vi.spyOn(Date, "now").mockReturnValue(Date.now());
    const fast = await tilesOf("desk-lamp-base.stl", 120);
    expect(fast.pattern).toEqual(usual.pattern);
  });

  it("keeps whole the two end walls of the church tower, which kiri cuts at the eaves", async () => {
    const { tiles } = await tilesOf("church-tower.stl");
    const { edges } = kirisSheet("church-tower");
    const eaves = edges.filter(({ kind, solid: [a, b] }) => kind === "cut" && [a, b].every((p) => Math.abs(p[2] - 1.05) < 1e-6) && Math.abs(a[1] - b[1]) < 1e-6);
    expect(eaves).toHaveLength(4);
    expect(tiles.faces.map((f) => f.flat.length).sort()).toEqual([4, 4, 4, 4, 4, 5, 5]);
    expect(tiles.notes).toEqual([]);
  });

  it.each(CIRCUIT_EXAMPLES.filter((m) => m.slug !== "church-tower"))("is the sheet that kiri cuts from the $title, as it lies there", async ({ slug }) => {
    const { mesh, tiles } = await tilesOf(`${slug}.stl`);
    const kiri = kirisSheet(slug);
    const scale = Math.sqrt(tiles.faces.reduce((sum, f) => sum + area(f.flat), 0) / kiri.area);
    const ours = ourEdges(tiles);
    const [from, to] = [lowest(kiri.edges), lowest(ours)];

    const pairs = kiri.edges.map(({ kind, flat, solid, gaps }) => {
      const [a, b] = flat.map((p) => times(minus(p, from), scale)) as [Vec2, Vec2];
      const same = ours.flatMap((e) => {
        const [p, q] = e.flat.map((r) => minus(r, to)) as [Vec2, Vec2];
        if (e.kind !== kind) return [];
        if (apart(a, p) + apart(b, q) < 1e-5) return [{ solid: e.solid, gaps: e.gaps }];
        return apart(a, q) + apart(b, p) < 1e-5 ? [{ solid: [e.solid[1], e.solid[0]], gaps: e.gaps }] : [];
      });
      expect(same, `${kind} from ${a} to ${b}`).toHaveLength(1);
      const sorted = (depths: readonly number[]): number[] => [...depths].sort((x, y) => x - y);
      sorted(gaps).forEach((depth, i) => expect(sorted(same[0]!.gaps)[i], `gap at ${a} to ${b}`).toBeCloseTo(depth * scale, 4));
      return { theirs: solid.map((p) => times(p, scale)), ours: same[0]!.solid };
    });
    expect(ours).toHaveLength(kiri.edges.length);

    // the same points of the same solid, turned but not mirrored
    const theirs = pairs.flatMap((p) => p.theirs);
    const folded = pairs.flatMap((p) => p.ours);
    for (const i of theirs.keys()) for (let j = 0; j < i; j++) {
      expect(Math.abs(apart(theirs[i]!, theirs[j]!) - apart(folded[i]!, folded[j]!))).toBeLessThan(1e-4);
    }
    const inside = volume(mesh.faces.map((f) => f.map((v) => mesh.vertices[v]!)));
    expect(inside).toBeGreaterThan(0);
    expect(volume(tiles.faces.map((f) => f.folded)) / (inside * scale ** 3)).toBeCloseTo(1, 5);
    const longest = Math.max(...ours.map((e) => apart(...e.flat)));
    expect(longest).toBeCloseTo(LONGEST_EDGE, 4);
    expect(tiles.notes).toEqual([]);
  });
});
