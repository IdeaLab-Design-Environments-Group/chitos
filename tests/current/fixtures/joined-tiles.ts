import type { PatternTile } from "../../../src/model/design.js";
import type { Joint, Tile, TileSet } from "../../../src/model/route-result.js";
import { tilesOf } from "./folded-tiles.js";

const near = (p: readonly number[], q: readonly number[]): boolean => Math.hypot(...p.map((v, k) => v - q[k]!)) < 1e-3;

/** Tiles of a pattern with hinges, seams and joints, as the core joins them where no two sides compete. They are not laid down on the first tile. */
export function joined(pattern: readonly PatternTile[]): TileSet {
  const tiles = tilesOf(pattern);
  const refs = pattern.flatMap((t, tile) => t.flat.map((_, side) => ({ tile, side })));
  const meets = (pose: "flat" | "folded", a: (typeof refs)[number], b: (typeof refs)[number]): boolean => {
    const [p, q] = [pattern[a.tile]![pose], pattern[b.tile]![pose]];
    return near(p[a.side]!, q[(b.side + 1) % q.length]!) && near(p[(a.side + 1) % p.length]!, q[b.side]!);
  };
  const faces = pattern.map(({ flat, folded }, id): Tile => ({
    ...tiles[id]!, sheet: 0, parent: -1, hinge: null, plate: flat, folded,
    sides: flat.map((_, side) => {
      const other = refs.find((b) => b.tile !== id && meets("folded", { tile: id, side }, b));
      const kind = !other ? "boundary" : meets("flat", { tile: id, side }, other) ? "hinge" : "seam";
      return { kind, partnerFace: other?.tile ?? -1, partnerSide: other?.side ?? -1, gap: 0 };
    }),
  }) as Tile);
  const seen = new Set([0]);
  for (const id of seen) for (const { kind, partnerFace, partnerSide } of faces[id]!.sides) {
    if (kind !== "hinge" || seen.has(partnerFace)) continue;
    seen.add(partnerFace);
    const { flat, rotation } = faces[partnerFace]!;
    const cosine = [0, 1, 2].reduce((sum, k) => sum + rotation[k]![2] * faces[id]!.rotation[k]![2], 0);
    const hinge = { side: partnerSide, a: flat[partnerSide]!, b: flat[(partnerSide + 1) % flat.length]!, foldAngle: Math.acos(Math.min(1, Math.max(-1, cosine))) };
    faces[partnerFace] = { ...faces[partnerFace]!, parent: id, hinge };
  }
  const joints = faces.flatMap((f) => f.sides.flatMap((s, side): Omit<Joint, "id" | "name">[] => {
    if (s.partnerFace < f.id) return [];
    const [p, q] = [f.flat[side]!, f.flat[(side + 1) % f.flat.length]!];
    const length = Math.hypot(p[0] - q[0], p[1] - q[1]);
    return [{ faceA: f.id, sideA: side, faceB: s.partnerFace, sideB: s.partnerSide, hinge: s.kind === "hinge", length, dihedral: 90, maxPins: length < 35 ? 3 : 5 }];
  })).map((j, id) => ({ ...j, id, name: `J${id + 1}` }));
  return { version: 1, faces, joints, notes: [] };
}
