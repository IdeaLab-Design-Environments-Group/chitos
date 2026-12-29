import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { partProblems } from "../../src/design/design-checks.js";
import { type DesignState, sceneOf } from "../../src/design/design-store.js";
import type { Vec2 } from "../../src/schema/route-result.js";
import { type CanvasHandlers, DesignCanvas } from "../../src/editor/design-canvas.js";
import { describeSpot, type Spot } from "../../src/editor/design-canvas-text.js";
import { all, event, filledDesign, find, spies, stateWith } from "../fixtures/design-mock.js";
import type { MockElement } from "../fixtures/mock-dom.js";
import { installNetDom, uninstallNetDom } from "../fixtures/net-dom.js";

const { design, tiles: { faces } } = filledDesign;
const components = sceneOf(stateWith())!.components;
const middleOf = (id: string): Vec2 => components.find((c) => c.id === id)!.bodyCentre;
/** Free ground on the tile above the battery's */
const FREE: Vec2 = middleOf("D10").map((x, i) => (x + middleOf("D11")[i]! + middleOf("D12")[i]!) / 3) as unknown as Vec2;

describe("DesignCanvas", () => {
  beforeEach(() => void installNetDom());
  afterEach(uninstallNetDom);

  const setup = (partial: Partial<DesignState> = {}) => {
    const on = spies<CanvasHandlers>("selectPart", "setTool", "placePart", "movePart", "togglePad");
    const canvas = new DesignCanvas(on);
    const show = (more: Partial<DesignState>): void => {
      const state = stateWith(more);
      canvas.update(state, sceneOf(state), partProblems(state.current!.design, faces), false);
    };
    show(partial);
    const svg = find(canvas.element, "svg");
    // the mock's screen is the drawing itself, so y points the other way
    const at = ([x, y]: Vec2) => event({ button: 0, pointerId: 1, clientX: x, clientY: -y });
    const click = (p: Vec2): void => {
      svg.dispatch("pointerdown", at(p));
      svg.dispatch("pointerup", at(p));
    };
    const tip = (): MockElement => find(canvas.element, ".canvas-tip");
    return { on, canvas, show, svg, at, click, tip };
  };

  it("selects the part that is clicked, and nothing beside the parts", () => {
    const { on, click } = setup();
    click(middleOf("D2"));
    click(FREE);
    expect(on.selectPart.mock.calls).toEqual([["D2"], [null]]);
  });

  it("marks both sides of the selected joint", () => {
    const { canvas, show } = setup({ joint: 0 });
    expect(all(canvas.element, ".canvas-joint")).toHaveLength(2);
    show({});
    expect(all(canvas.element, ".canvas-joint")).toHaveLength(0);
  });

  it("takes the focus from whatever had it, without showing the keyboard cursor", () => {
    const { canvas, click, svg } = setup();
    click(middleOf("D2"));
    expect(document.activeElement).toBe(svg);
    expect(all(canvas.element, ".canvas-cursor")).toHaveLength(0);
    expect(canvas.element.classList.contains("is-pointed")).toBe(true);
    svg.dispatch("keydown", event({ key: "ArrowUp" }));
    expect(all(canvas.element, ".canvas-cursor").length).toBeGreaterThan(0);
    expect(canvas.element.classList.contains("is-pointed")).toBe(false);
  });

  it("drags a part, keeping it where it fits, and moves it on release", () => {
    const { on, canvas, svg, at, tip } = setup();
    svg.dispatch("pointerdown", at(middleOf("D10")));
    svg.dispatch("pointermove", at(FREE));
    expect(tip().textContent).toMatch(/^D10 on tile \d$/);
    expect(on.movePart).not.toHaveBeenCalled();
    svg.dispatch("pointermove", at([1000, 1000]));
    expect(tip().textContent).toBe("D10 stays here: off the tiles");
    expect(canvas.stopDrag()).toBe(true);
    svg.dispatch("pointerup", at(FREE));
    expect(on.movePart).not.toHaveBeenCalled();

    svg.dispatch("pointerdown", at(middleOf("D10")));
    svg.dispatch("pointermove", at(FREE));
    svg.dispatch("pointerup", at(FREE));
    expect(on.movePart).toHaveBeenCalledOnce();
    expect(on.movePart.mock.calls[0]![0]).toMatchObject({ id: "D10", tile: design.parts.find((p) => p.id === "D10")!.tile });
  });

  it("draws a dragged part once and then only moves it, until it turns", () => {
    const { canvas, show, svg, at } = setup({ tool: { kind: "place", footprint: "R_1206", rot: 0 } });
    const ghost = () => find(canvas.element, ".canvas-ghost");
    svg.dispatch("pointermove", at(FREE));
    const [body] = ghost().children;
    expect(ghost().getAttribute("transform")).toBeNull();
    svg.dispatch("pointermove", at([FREE[0] + 1, FREE[1]]));
    expect(ghost().children[0]).toBe(body);
    const [x, y] = /translate\((\S+) (\S+)\)/.exec(ghost().getAttribute("transform")!)!.slice(1).map(Number);
    expect(Math.hypot(x!, y!)).toBeCloseTo(1, 6);
    show({ tool: { kind: "place", footprint: "R_1206", rot: 90 } });
    expect(ghost().children[0]).not.toBe(body);
    expect(ghost().getAttribute("transform")).toBeNull();
  });

  it("does not take a shaky click for a drag", () => {
    const { on, svg, at } = setup();
    const [x, y] = middleOf("D2");
    svg.dispatch("pointerdown", at([x, y]));
    svg.dispatch("pointermove", at([x + 1, y + 1]));
    svg.dispatch("pointerup", at([x + 1, y + 1]));
    expect(on.selectPart).toHaveBeenCalledWith("D2");
    expect(on.movePart).not.toHaveBeenCalled();
  });

  it("previews a picked part, says why it does not fit, and places it where it does", () => {
    const { on, svg, at, click, tip } = setup({ tool: { kind: "place", footprint: "R_1206", rot: 0 } });
    svg.dispatch("pointermove", at(middleOf("BT1")));
    expect(tip().textContent).toBe("R_1206 does not fit here: overlaps BT1.");
    expect(tip().classList.contains("is-bad")).toBe(true);
    click(middleOf("BT1"));
    expect(on.placePart).not.toHaveBeenCalled();
    click(FREE);
    expect(on.placePart).toHaveBeenCalledOnce();
    expect(on.placePart.mock.calls[0]![0]).toMatchObject({ footprint: "R_1206", rot: 0 });
  });

  it("puts clicked pads on the open net", () => {
    const { on, click, svg, at, tip } = setup({ tool: { kind: "wire", net: "GND" } });
    const d2 = components.find((c) => c.id === "D2")!;
    const pad = d2.pads.find((p) => p.net === "PWR")!;
    svg.dispatch("pointermove", at(pad.pos));
    expect(tip().textContent).toBe(`Click puts D2 pad ${pad.name} on GND, off PWR.`);
    click(pad.pos);
    expect(on.togglePad).toHaveBeenCalledWith("D2", pad.name, "GND");
  });

  it("outlines the selected part and those that do not fit", () => {
    const overlapping = { ...design, parts: design.parts.map((p) => (p.id === "D2" ? { ...p, tile: 0, pos: design.parts.find((q) => q.id === "D1")!.pos } : p)) };
    const { canvas } = setup({ current: { ...filledDesign, design: overlapping }, part: "D3" });
    expect(all(canvas.element, ".canvas-selected")).toHaveLength(1);
    expect(all(canvas.element, ".canvas-problem").length).toBeGreaterThan(0);
  });

  it("works from the keyboard: move the cursor, select, pick up", () => {
    const { on, canvas, show, svg, tip } = setup();
    canvas.focus();
    expect(all(canvas.element, ".canvas-cursor").length).toBeGreaterThan(0);
    // the cursor starts in the middle of the first tile, on the battery
    expect(tip().textContent).toBe("BT1: Enter selects it.");
    const arrow = event({ key: "ArrowUp" });
    svg.dispatch("keydown", arrow);
    expect(arrow.preventDefault).toHaveBeenCalled();
    svg.dispatch("keydown", event({ key: "ArrowDown" }));
    svg.dispatch("keydown", event({ key: "Enter" }));
    expect(on.selectPart).toHaveBeenCalledWith("BT1");
    show({ part: "BT1" });
    svg.dispatch("keydown", event({ key: "Enter" }));
    expect(on.setTool).toHaveBeenCalledWith({ kind: "move", part: "BT1", rot: design.parts.find((p) => p.id === "BT1")!.rot });
    svg.dispatch("blur");
    expect(all(canvas.element, ".canvas-cursor")).toHaveLength(0);
  });
});

describe("describeSpot", () => {
  const spot = (rest: Partial<Spot>): string => describeSpot({ tool: null, fit: null, pad: null, part: null, selected: null, keyboard: false, ...rest });

  it("names what a click does", () => {
    expect(spot({})).toBe("Click a part to select it, or drag it to move it.");
    expect(spot({ selected: "D1" })).toBe("D1: R turns it, Delete removes it, dragging moves it.");
    expect(spot({ tool: { kind: "place", footprint: "R_1206", rot: 0 }, fit: { ok: true } })).toBe("Click a tile to put R_1206 there. R turns it, Esc stops.");
    expect(spot({ tool: { kind: "wire", net: "SIG" } })).toBe("Click the pads that belong on SIG. Esc stops.");
    expect(spot({ tool: { kind: "wire", net: "SIG" }, pad: { part: "D1", pad: "1", net: "SIG" } })).toBe("Click takes D1 pad 1 off SIG.");
  });

  it("names the keys instead when the keyboard is used", () => {
    expect(spot({ keyboard: true })).toBe("Arrow keys move the cursor.");
    expect(spot({ keyboard: true, part: "D1", selected: "D1" })).toBe("D1: Enter picks it up, R turns it, Delete removes it.");
    expect(spot({ keyboard: true, tool: { kind: "move", part: "D1", rot: 0 }, fit: { ok: true } })).toBe("Enter puts D1 down. R turns it, Esc stops.");
  });
});
