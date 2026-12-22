import { describe, expect, it } from "vitest";
import { bodyOutline, courtyard, insetPolygon, jointName, padOutline, sideGaps, stadium, TILE_GAP } from "../../../src/model/net-outlines.js";
import type { ComponentPad, RoutedComponent, Vec2 } from "../../../src/model/route-result.js";
import type { Design } from "../../../src/model/design.js";
import { FAB_NAMES, fabFootprint } from "../../../src/model/fab-library.js";
import { placeComponents } from "../../../src/model/placed-components.js";
import { mixedUnrouted } from "../fixtures/mixed-scene.js";

const area = (p: readonly Vec2[]): number =>
  p.reduce((sum, a, i) => sum + (a[0] * p[(i + 1) % p.length]![1] - p[(i + 1) % p.length]![0] * a[1]) / 2, 0);
const offLine = (p: Vec2, a: Vec2, b: Vec2): number =>
  ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / Math.hypot(b[0] - a[0], b[1] - a[1]);

const EMPTY: Design = {
  version: 1, name: "", mesh: { vertices: [], faces: [] }, longestEdge: 70, maxTiles: 4, parts: [], nets: [], pads: [], jointPins: [],
};
const square: Vec2[] = [[0, 0], [10, 0], [10, 10], [0, 10]];
const ell = mixedUnrouted.faces[0]!.flat;

describe("insetPolygon", () => {
  it.each<[string, readonly Vec2[]]>([
    ["a square", square],
    ["a scalene triangle", [[0, 0], [10, 0], [2, 7]]],
    ["a non-convex tile", ell],
  ])("moves every side of %s inward by its own gap", (_name, poly) => {
    const gaps = poly.map((_, i) => 0.4 + 0.2 * i);
    const inner = insetPolygon(poly, gaps);
    poly.forEach((a, i) => {
      const b = poly[(i + 1) % poly.length]!;
      expect(offLine(inner[i]!, a, b)).toBeCloseTo(gaps[i]!, 9);
      expect(offLine(inner[(i + 1) % poly.length]!, a, b)).toBeCloseTo(gaps[i]!, 9);
    });
    expect(area(inner)).toBeLessThan(area(poly));
  });

  it("goes inward for a clockwise polygon too", () => {
    expect(area(insetPolygon([...square].reverse(), square.map(() => 1)))).toBeCloseTo(-64, 9);
  });

  it("copes with a corner on a straight side", () => {
    const inner = insetPolygon([[0, 0], [5, 0], [10, 0], [10, 10], [0, 10]], [1, 1, 1, 1, 1]);
    expect(inner[1]).toEqual([5, 1]);
  });

  it("gives up some gap rather than turn a sliver inside out", () => {
    const sliver: Vec2[] = [[0, 0], [30, 0], [30, 1], [0, 1]];
    const inner = insetPolygon(sliver, [0.8, 0.8, 0.8, 0.8]);
    expect(area(inner)).toBeGreaterThan(0);
    expect(inner[3]![1]).toBeGreaterThan(inner[0]![1]);
  });
});

describe("sideGaps", () => {
  it("leaves the plain gap on open sides and outward folds", () => {
    expect(sideGaps(mixedUnrouted.faces[0]!, mixedUnrouted.joints)).toEqual(ell.map(() => TILE_GAP));
  });
  it("widens the gap where two tiles close onto their outer sides", () => {
    // a right-angle valley closes 1.5 mm tiles by their full thickness
    expect(sideGaps(mixedUnrouted.faces[2]!, mixedUnrouted.joints)[1]).toBeCloseTo(1.5, 1);
    expect(sideGaps(mixedUnrouted.faces[3]!, mixedUnrouted.joints)[3]).toBeCloseTo(1.5, 1);
  });
});

const pad = (pos: Vec2, size: Vec2, over: Partial<ComponentPad> = {}): ComponentPad =>
  ({ name: "1", net: null, pos, size, round: false, side: "top", ...over });
const part = (body: Vec2, pads: ComponentPad[], over: Partial<RoutedComponent> = {}): RoutedComponent =>
  ({ id: "X", footprint: "X", face: 0, pos: [0, 0], axis: [1, 0], body, bodyCentre: [0, 0], pads, ...over });
const span = (pts: readonly Vec2[]): number[] => {
  const [xs, ys] = [pts.map((p) => p[0]), pts.map((p) => p[1])];
  return [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
};
const expectSpan = (pts: readonly Vec2[], want: number[]): void => span(pts).forEach((v, i) => expect(v).toBeCloseTo(want[i]!, 6));

describe("bodyOutline", () => {
  it("sits between two end pads", () => {
    expectSpan(bodyOutline(part([5.2, 2.2], [pad([-1.7, 0], [1.4, 1.7]), pad([1.7, 0], [1.4, 1.7])])), [-1, 1, -1.1, 1.1]);
  });
  it("turns with the part", () => {
    const turned = part([5.2, 2.2], [pad([0, -1.7], [1.4, 1.7]), pad([0, 1.7], [1.4, 1.7])], { axis: [0, 1] });
    expectSpan(bodyOutline(turned), [-1.1, 1.1, -1, 1]);
  });
  it("runs a coin cell holder from its tab to the far end, over the pad below the cell", () => {
    const holder = part([25.73, 16.04], [pad([-11.45, 0], [2.5, 6]), pad([0, 0], [17.8, 17.8], { round: true, side: "bottom" })]);
    expectSpan(bodyOutline(holder), [-10.2, 12.865, -8.02, 8.02]);
  });
  it("stays inside the pads on all four sides", () => {
    const quad = part([10, 10], [pad([-4, 1], [1, 0.4]), pad([4, 1], [1, 0.4]), pad([1, -4], [0.4, 1]), pad([1, 4], [0.4, 1])]);
    expectSpan(bodyOutline(quad), [-3.5, 3.5, -3.5, 3.5]);
  });
  it("covers its pads when they are under the part", () => {
    const header = part([3.6, 11.2], [-3.81, -1.27, 1.27, 3.81].map((y) => pad([0, y], [1.7, 1.7], { round: true })));
    expectSpan(bodyOutline(header), [-1.8, 1.8, -5.6, 5.6]);
  });
});

describe("a real fab part whose body is away from its origin", () => {
  const place = (footprint: string, rot: number): RoutedComponent =>
    placeComponents({ ...EMPTY, parts: [{ id: "J1", footprint, tile: 0, pos: [100, 50], rot }] })[0]!;

  it("takes the footprint's own courtyard, for every part", () => {
    for (const name of FAB_NAMES) {
      const { min, max } = fabFootprint(name)!.courtyard;
      expectSpan(courtyard(place(name, 0)), [100 + min[0], 100 + max[0], 50 + min[1], 50 + max[1]]);
      expectSpan(courtyard(place(name, 90)), [100 - max[1], 100 - min[1], 50 + min[0], 50 + max[0]]);
    }
  });

  it("stands a pin header's body beside its pads", () => {
    const { pads, courtyard: { min, max } } = fabFootprint("PinHeader_01x04_P2.54mm_Horizontal_SMD")!;
    const inner = Math.max(...pads.map((p) => p.pos[0] + p.size[0] / 2));
    expectSpan(bodyOutline(place("PinHeader_01x04_P2.54mm_Horizontal_SMD", 0)), [100 + inner, 100 + max[0], 50 + min[1], 50 + max[1]]);
  });
});

describe("outlines", () => {
  it("draws the courtyard and pads turned with the part", () => {
    const turned = part([4, 2], [pad([0, 1.7], [1.4, 1.7])], { axis: [0, 1] });
    expectSpan(courtyard(turned), [-1, 1, -2, 2]);
    expectSpan(padOutline(turned, turned.pads[0]!), [-0.85, 0.85, 1, 2.4]);
  });
  it("draws a housing as a rounded bar along its pins", () => {
    expectSpan(stadium([10, 5], [0, 1], 12, 4), [8, 12, -1, 11]);
  });
});

describe("jointName", () => {
  it("numbers seams and hinges apart, as the router's step labels do", () => {
    expect([0, 1, 2].map((j) => jointName(mixedUnrouted.joints, j))).toEqual(["seam 1", "hinge 1", "hinge 2"]);
  });
});
