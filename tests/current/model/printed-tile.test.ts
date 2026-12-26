import { describe, expect, it } from "vitest";
import { cableSizes } from "../../../src/model/cable-geometry.js";
import { drillings } from "../../../src/model/export-drill.js";
import { housingFootprints } from "../../../src/model/export-seats.js";
import { insetPolygon, sideGaps, TILE_GAP } from "../../../src/model/net-outlines.js";
import type { NetScene } from "../../../src/model/net-scene.js";
import { inPolygon } from "../../../src/model/polygon.js";
import { hingeGapDepth, printedTiles } from "../../../src/model/printed-tile.js";
import type { Vec2 } from "../../../src/model/route-result.js";
import { routedScene, tilesScene } from "../view/net-dom.js";

const plates = ({ faces, joints }: NetScene): Vec2[][] => faces.map((f) => insetPolygon(f.flat, sideGaps(f, joints)));
const hinges = ({ faces }: NetScene): number => faces.reduce((sum, f) => sum + f.sides.filter((s) => s.kind === "hinge").length, 0);
const extra = (scene: NetScene): number => printedTiles(scene).flat().length - plates(scene).flat().length;
const onlyTiles = (scene: NetScene): NetScene => ({ ...scene, components: [], result: null });

describe("printedTiles", () => {
  it("draws a side back in its middle at a hinge and leaves cut sides straight", () => {
    const scene = onlyTiles(tilesScene("cube"));
    const outlines = printedTiles(scene);
    // the right triangle that is half of a 70 mm square: 0.16 * 2 * twice its area over its perimeter
    const depth = 0.32 * (70 * 70) / (70 + 70 + 70 * Math.SQRT2);
    scene.faces.forEach(({ flat, sides }, i) => {
      const added = outlines[i]!.filter((p) => !plates(scene)[i]!.some((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 1e-9));
      const middles = sides.flatMap(({ kind }, k): Vec2[] => {
        const [a, b] = [flat[k]!, flat[(k + 1) % flat.length]!];
        return kind === "hinge" ? [[(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]] : [];
      });
      expect(added).toHaveLength(middles.length);
      added.forEach((p, k) => {
        expect(Math.hypot(p[0] - middles[k]![0], p[1] - middles[k]![1])).toBeCloseTo(depth, 6);
        expect(inPolygon(flat, p)).toBe(true);
      });
    });
    expect(depth).toBeGreaterThan(TILE_GAP);
  });

  it.each(["tetra", "cube"] as const)("leaves tile under everything on the routed %s", (name) => {
    const scene = routedScene(name);
    const outlines = printedTiles(scene);
    const result = scene.result!;
    const { wireRadius } = cableSizes(result.params);
    const around = ([x, y]: Vec2, r: number): Vec2[] => [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [x + r * Math.cos((i * Math.PI) / 4), y + r * Math.sin((i * Math.PI) / 4)]);
    const along = (a: Vec2, b: Vec2): Vec2[] => Array.from({ length: 21 }, (_, i): Vec2 => [a[0] + ((b[0] - a[0]) * i) / 20, a[1] + ((b[1] - a[1]) * i) / 20]);
    const needed = [
      ...drillings(scene).map(({ face, pos, diameter }) => ({ face, points: around(pos, diameter / 2) })),
      ...housingFootprints(scene).map(({ face, outline }) => ({ face, points: outline.flatMap((p, i) => along(p, outline[(i + 1) % outline.length]!)) })),
      ...result.nets.flatMap((n) => n.segments).filter((s) => s.kind === "run" || s.kind === "pad")
        .map(({ a, b }) => ({ face: a.face, points: along(a.pos, b.pos).flatMap((p) => around(p, wireRadius)) })),
    ];
    expect(needed.length).toBeGreaterThan(20);
    const plate = plates(scene);
    for (const { face, points } of needed) for (const p of points) {
      // what hangs over the tile's edge does so with or without gaps
      if (inPolygon(plate[face]!, p)) expect(inPolygon(outlines[face]!, p), `${face}: ${p}`).toBe(true);
    }
  });

  it("still opens the gaps that nothing is in the way of", () => {
    expect(extra(onlyTiles(routedScene("cube")))).toBe(hinges(routedScene("cube")));
    expect(extra(routedScene("cube"))).toBeGreaterThan(0);
  });
});

describe("hingeGapDepth", () => {
  it("is the same for a triangle from any corner order and grows with the tile", () => {
    const triangle: Vec2[] = [[0, 0], [70, 0], [35, 60.62]];
    expect(hingeGapDepth(triangle, 0)).toBeCloseTo(0.32 * (70 * 60.62) / 210, 2);
    expect(hingeGapDepth([...triangle].reverse(), 0)).toBeCloseTo(hingeGapDepth(triangle, 1), 9);
    expect(hingeGapDepth(triangle.map(([x, y]): Vec2 => [2 * x, 2 * y]), 0)).toBeCloseTo(2 * hingeGapDepth(triangle, 0), 9);
  });

  it("does not vanish where a corner lies on a straight side", () => {
    expect(hingeGapDepth([[0, 0], [30, 0], [60, 0], [60, 60], [0, 60]], 0)).toBeGreaterThan(3);
  });
});
