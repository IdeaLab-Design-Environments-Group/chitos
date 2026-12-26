import { existsSync, readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { EXAMPLE_MESHES } from "../../../src/model/example-meshes.js";
import { area } from "../../../src/model/polygon.js";
import { hingeGapDepth } from "../../../src/model/printed-tile.js";
import type { TileSet, Vec2, Vec3 } from "../../../src/model/route-result.js";
import { parseMesh } from "../../../src/pipeline/import.js";
import { kirigamize } from "../../../src/pipeline/kirigamize.js";
import { importMesh } from "../../../src/pipeline/mesh-import.js";
import type { CoreFactory, CoreModule } from "../../../src/services/core-module.js";
import { makeTiles } from "../../../src/services/make-tiles.js";

const CORE = new URL("../../../public/core/chitos.mjs", import.meta.url);
const LONGEST_EDGE = 70;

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

function kirisSheet(bytes: Uint8Array): { edges: Edge[]; area: number } {
  const { sheet } = kirigamize(parseMesh(bytes, "stl"), { verify: false });
  const flat = sheet.vertices.map(({ x, y }): Vec2 => [x, y]);
  const solid = sheet.goalPos.map(({ x, y, z }): Vec3 => [x, y, z]);
  const edges = sheet.edges.flatMap(({ a, b, faces }, i): Edge[] => {
    if (faces.length === 2 && Math.abs(sheet.foldAngle[i]!) < 1e-4) return [];
    const gaps = faces.length === 2 ? faces.map((f) => kirisGap(sheet.faces[f]!.map((v) => flat[v]!))) : [];
    return [{ kind: faces.length === 2 ? "hinge" : "cut", flat: [flat[a]!, flat[b]!], solid: [solid[a]!, solid[b]!], gaps }];
  });
  return { edges, area: sheet.faces.reduce((sum, f) => sum + area(f.map((v) => flat[v]!)), 0) };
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

  const tilesOf = async (file: string) => {
    const bytes = new Uint8Array(readFileSync(new URL(`../../../public/examples/${file}`, import.meta.url)));
    const mesh = await importMesh(file, bytes);
    return { bytes, mesh, tiles: JSON.parse(makeTiles(core, JSON.stringify({ mesh, longestEdge: LONGEST_EDGE, maxTiles: 12 }))) as TileSet };
  };

  it("keeps whole the two end walls of the church tower, which kiri cuts at the eaves", async () => {
    const { bytes, tiles } = await tilesOf("church-tower.stl");
    const { edges } = kirisSheet(bytes);
    const eaves = edges.filter(({ kind, solid: [a, b] }) => kind === "cut" && [a, b].every((p) => Math.abs(p[2] - 1.05) < 1e-6) && Math.abs(a[1] - b[1]) < 1e-6);
    expect(eaves).toHaveLength(4);
    expect(tiles.faces.map((f) => f.flat.length).sort()).toEqual([4, 4, 4, 4, 4, 5, 5]);
    expect(tiles.notes).toEqual([]);
  });

  it.each(EXAMPLE_MESHES.filter((m) => m.slug !== "church-tower"))("is the sheet that kiri cuts from the $title, as it lies there", async ({ file }) => {
    const { bytes, mesh, tiles } = await tilesOf(file);
    const kiri = kirisSheet(bytes);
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
