import { describe, expect, it } from "vitest";
import { assignPad, newDesign } from "../../../src/model/design-commands.js";
import { centredAt, centreOf, padAtPoint, partAtPoint, placePart, slideTo, turnToFit } from "../../../src/model/design-placement.js";
import { fitsOnTile, placeComponents } from "../../../src/model/placed-components.js";
import type { DesignPart } from "../../../src/model/design.js";
import type { Tile, Vec2 } from "../../../src/model/route-result.js";

const square = (id: number, x: number, side = 50) => ({ id, flat: [[x, 0], [x + side, 0], [x + side, side], [x, side]] }) as unknown as Tile;
const faces = [square(0, 0), square(1, 50)];
const empty = newDesign("t", { vertices: [[0, 0, 0], [1, 0, 0], [0, 1, 0]], faces: [[0, 1, 2]] });
const led: DesignPart = { id: "D1", footprint: "LED_1206", tile: 0, pos: [25, 25], rot: 0 };
const USB = "Conn_USB_A_Plain";
const near = (a: Vec2, b: Vec2) => Math.hypot(a[0] - b[0], a[1] - b[1]);

describe("centres", () => {
  it("is where the middle of the part's room lies, not its origin", () => {
    const usb = { ...led, footprint: USB };
    const [component] = placeComponents({ ...empty, parts: [usb] });
    expect(near(centreOf(usb), component!.bodyCentre)).toBeLessThan(1e-9);
    expect(near(centreOf(usb), usb.pos)).toBeGreaterThan(0.4);
    const moved = centredAt({ ...usb, rot: 30 }, [12, 34]);
    expect(near(centreOf(moved), [12, 34])).toBeLessThan(1e-9);
  });
});

describe("placePart", () => {
  it("puts the part on the tile under the point", () => {
    expect(placePart(empty, faces, led, [75, 25])).toMatchObject({ part: { tile: 1 }, check: { ok: true } });
  });

  it("says why it does not fit", () => {
    expect(placePart(empty, faces, led, [200, 25]).check).toEqual({ ok: false, reason: "off the tiles" });
    expect(placePart(empty, faces, led, [1, 25]).check).toEqual({ ok: false, reason: "off the tile" });
    const taken = { ...empty, parts: [led] };
    expect(placePart(taken, faces, { ...led, id: "D2" }, [26, 25]).check).toEqual({ ok: false, reason: "overlaps D1" });
  });
});

describe("slideTo", () => {
  it("goes all the way when there is room, onto another tile too", () => {
    const moved = slideTo(empty, faces, led, [80, 30]);
    expect(moved.tile).toBe(1);
    expect(near(centreOf(moved), [80, 30])).toBeLessThan(1e-9);
  });

  it("stops at the edge", () => {
    const moved = slideTo(empty, faces, led, [25, -40]);
    expect(fitsOnTile(empty, faces, moved)).toEqual({ ok: true });
    expect(fitsOnTile(empty, faces, { ...moved, pos: [moved.pos[0], moved.pos[1] - 0.5] }).ok).toBe(false);
  });

  it("stays put when it cannot move at all", () => {
    const stuck = { ...led, pos: [-20, -20] as Vec2 };
    expect(slideTo(empty, faces, stuck, [-30, -20])).toEqual(stuck);
  });
});

describe("turnToFit", () => {
  const holder: DesignPart = { ...led, id: "BT1", footprint: "Battery-Holder_Coin-Cell_CR2032_Linx_BAT-HLD-001" };
  const strip = [{ id: 0, flat: [[0, 0], [60, 0], [60, 21], [0, 21]] }] as unknown as Tile[];

  it("turns about the middle", () => {
    const usb = { ...led, footprint: USB };
    const turned = turnToFit(empty, faces, usb, 90)!;
    expect(turned.rot).toBe(90);
    expect(near(centreOf(turned), centreOf(usb))).toBeLessThan(1e-9);
  });

  it("skips turns that do not fit", () => {
    const lying = { ...holder, pos: [30, 10.5] as Vec2 };
    expect(fitsOnTile(empty, strip, lying)).toEqual({ ok: true });
    expect(turnToFit(empty, strip, lying, 90)!.rot).toBe(180);
    expect(turnToFit(empty, strip, { ...lying, rot: 180 }, -90)!.rot).toBe(0);
  });

  it("is null when no turn fits", () => {
    expect(turnToFit(empty, faces, { ...holder, pos: [2, 2] }, 90)).toBeNull();
  });
});

describe("picking", () => {
  const design = assignPad({ ...empty, parts: [{ ...led, rot: 90 }, { ...led, id: "D2", pos: [75, 25] }] }, "D1", "1", "GND");
  const components = placeComponents(design);
  const pad = components[0]!.pads.find((p) => p.name === "2")!;

  it("finds the part under a point, turned or not", () => {
    expect(partAtPoint(components, [25, 27])).toBe("D1");
    expect(partAtPoint(components, [27, 25])).toBeNull();
    expect(partAtPoint(components, [77, 25])).toBe("D2");
    expect(partAtPoint(components, [27, 25], 2)).toBe("D1");
  });

  it("finds the nearest pad within reach", () => {
    expect(padAtPoint(components, pad.pos, 0)).toEqual({ part: "D1", pad: "2", net: null });
    expect(padAtPoint(components, [pad.pos[0] + 1.5, pad.pos[1]], 0)).toBeNull();
    expect(padAtPoint(components, [pad.pos[0] + 1.5, pad.pos[1]], 2)).toMatchObject({ part: "D1", pad: "2" });
    expect(padAtPoint(components, components[0]!.pads.find((p) => p.name === "1")!.pos, 5)).toEqual({ part: "D1", pad: "1", net: "GND" });
  });

  it("passes over pads without a name, which only hold the part down", () => {
    const [header] = placeComponents({ ...empty, parts: [{ ...led, footprint: "Header_JST_PH_1x02_P2mm_Vertical_SMD" }] });
    const loose = header!.pads.map((p, i) => ({ ...p, name: i === 0 ? "" : p.name }));
    expect(padAtPoint([{ ...header!, pads: loose }], loose[0]!.pos, 0)).toBeNull();
    expect(padAtPoint([header!], loose[0]!.pos, 0)).not.toBeNull();
  });
});
