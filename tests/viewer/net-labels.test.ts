import { describe, expect, it } from "vitest";
import { placeLabels, type Obstacle } from "../../src/viewer/net-labels.js";
import type { RoutedComponent, Vec2 } from "../../src/schema/route-result.js";
import { mixedRouted, mixedUnrouted } from "../fixtures/mixed-scene.js";
import { routedScene } from "../fixtures/net-dom.js";

const near = ([a, b, r]: Obstacle, [x, y]: readonly [number, number]): number => {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy) - r;
};

describe("placeLabels", () => {
  it("puts a name above its part when that is free", () => {
    const [r1] = placeLabels(mixedUnrouted);
    expect(r1!.at[0]).toBeCloseTo(15);
    expect(r1!.at[1]).toBeGreaterThan(46.1);
  });

  it("writes on a part that is big enough", () => {
    const part: RoutedComponent = { id: "BT1", footprint: "X", face: 0, pos: [30, 20], axis: [1, 0], body: [25, 16], bodyCentre: [30, 20], pads: [], cell: { pos: [31, 20], radius: 10 } };
    expect(placeLabels({ ...mixedUnrouted, components: [part] })[0]!.at).toEqual([31, 20]);
  });

  it("follows the body of a part drawn away from its origin", () => {
    const part = (body: Vec2): RoutedComponent => ({ id: "J1", footprint: "X", face: 0, pos: [15, 20], axis: [1, 0], body, bodyCentre: [19, 14], pads: [] });
    const at = (body: Vec2): Vec2 => placeLabels({ ...mixedUnrouted, components: [part(body)] })[0]!.at;
    expect(at([12, 10])).toEqual([19, 14]);
    const [x, y] = at([8, 4]);
    expect(x).toBeCloseTo(19);
    expect(y).toBeGreaterThan(16);
    expect(y).toBeLessThan(18.5);
  });

  it("writes on the body, not over the pads beside it", () => {
    const pads = [{ name: "1", net: null, pos: [11, 20] as Vec2, size: [2, 8] as Vec2, round: false, side: "top" as const }];
    const part: RoutedComponent = { id: "J1", footprint: "X", face: 0, pos: [11, 20], axis: [1, 0], body: [10, 12], bodyCentre: [15, 20], pads };
    const { at } = placeLabels({ ...mixedUnrouted, components: [part] })[0]!;
    expect(at[0]).toBeCloseTo(16);
    expect(at[1]).toBeCloseTo(20);
  });

  it("moves a name off the cables", () => {
    for (const { at, part } of placeLabels(mixedRouted)) {
      for (const net of mixedRouted.result!.nets) for (const s of net.segments) {
        if (s.a.face === part.face) expect(near([s.a.pos, s.b.pos, 0.785], at)).toBeGreaterThan(0);
      }
    }
  });

  it("finds a clear place for most names on a busy net", () => {
    const scene = routedScene("cube");
    const labels = placeLabels(scene);
    const clear = labels.filter(({ at, part }) =>
      scene.result!.nets.every((n) => n.segments.every((s) => s.a.face !== part.face || near([s.a.pos, s.b.pos, 0.785], at) > 0.5)));
    expect(clear.length).toBeGreaterThan(labels.length * 0.9);
  });

  it("keeps names apart", () => {
    const part = (id: string, y: number): RoutedComponent => ({ id, footprint: "X", face: 0, pos: [15, y], axis: [1, 0], body: [4, 2], bodyCentre: [15, y], pads: [] });
    const [a, b] = placeLabels({ ...mixedUnrouted, components: [part("D1", 20), part("D2", 25.5)] });
    expect(Math.hypot(a!.at[0] - b!.at[0], a!.at[1] - b!.at[1])).toBeGreaterThan(2.4);
  });
});
