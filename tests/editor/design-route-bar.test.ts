import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cableLength } from "../../src/design/design-checks.js";
import type { DesignState, Routed } from "../../src/design/design-store.js";
import { circuitNote, RouteBar, type RouteHandlers, routeReport } from "../../src/editor/design-route-bar.js";
import { emptyDesign, filledDesign, find, installDesignDom, result, spies, stateWith, textOf } from "../fixtures/design-mock.js";
import { button, uninstallNetDom } from "../fixtures/net-dom.js";

const length = `${cableLength(result).toFixed(0)} mm of cable`;
const routed: Routed = { ...filledDesign, result, stoppedEarly: false };
const edited = { ...filledDesign, design: { ...filledDesign.design, parts: filledDesign.design.parts.slice(1), pads: filledDesign.design.pads.filter((p) => p.part !== filledDesign.design.parts[0]!.id) } };
const unverified = { ...result, verification: { ...result.verification, ok: false } };
const [first, ...others] = result.verification.nets;
const incomplete = { ...result, verification: { ok: false, shorts: [], messages: [], nets: [{ ...first!, reached: first!.terminals - 3, connected: false }, ...others] } };
const pads = result.verification.nets.reduce((sum, n) => sum + n.terminals, 0);
const report = (partial: Partial<DesignState>) => routeReport(stateWith(partial), 65_000)!;

describe("routeReport", () => {
  it("has nothing to say without a design", () => {
    expect(routeReport(stateWith({ current: null }), 0)).toBeNull();
  });

  it("says why a design cannot be routed yet", () => {
    expect(report({ current: emptyDesign })).toMatchObject({ title: "Not routed yet", detail: "There are no parts yet.", blocked: true });
    expect(report({})).toMatchObject({ title: "Not routed yet", detail: "", action: "Route", blocked: false });
  });

  it("waits for the tiles", () => {
    expect(report({ busy: "Making the tiles" })).toMatchObject({ title: "Not routed yet", detail: "Making the tiles…", blocked: true });
    expect(report({ busy: "Making the tiles", routed })).toMatchObject({ title: "Routed", detail: "Making the tiles…", blocked: true });
  });

  it("shows the time and the best length so far while routing", () => {
    const routing = { ...filledDesign, startedAt: 0, best: null };
    expect(report({ routing })).toMatchObject({ title: "Routing, 1 min 5 s", detail: "Looking for a first solution", action: null });
    expect(report({ routing: { ...routing, startedAt: 60_000, best: result } })).toMatchObject({ title: "Routing, 5 s", detail: `Best so far: ${length}` });
  });

  it("tells a finished routing from one stopped early", () => {
    expect(report({ routed })).toMatchObject({ tone: "ok", title: "Routed", detail: length });
    expect(report({ routed: { ...routed, stoppedEarly: true } }).detail).toBe(`${length}, stopped early`);
  });

  it("says that the check failed; the summary beside the net lists why", () => {
    expect(report({ routed: { ...routed, result: unverified } })).toMatchObject({ tone: "bad", title: "Routed, but the check failed", detail: length, problems: [] });
  });

  it("calls a routing with pads left out incomplete, and counts them", () => {
    expect(report({ routed: { ...routed, result: incomplete } })).toMatchObject({ tone: "warn", title: "Incomplete", detail: `3 of ${pads} pads left out, ${length}`, action: "Route again" });
    const shorted = { ...incomplete, verification: { ...incomplete.verification, shorts: ["PWR touches GND"] } };
    expect(report({ routed: { ...routed, result: shorted } })).toMatchObject({ tone: "bad", title: "Routed, but the check failed", detail: `3 of ${pads} pads left out, ${length}` });
    expect(report({ routing: { ...filledDesign, startedAt: 0, best: incomplete } }).detail).toBe(`Best so far: 3 of ${pads} pads left out, ${length}`);
  });

  it("marks a routing of an older design, also when the new one cannot be routed", () => {
    expect(report({ routed, current: edited })).toMatchObject({ tone: "warn", title: "Out of date", action: "Route again", blocked: false });
    expect(report({ routed, current: emptyDesign })).toMatchObject({ tone: "warn", title: "Out of date", detail: "There are no parts yet.", blocked: true });
  });

  it("gives the router's reason when it failed", () => {
    expect(report({ routeError: "No routing found." })).toMatchObject({ tone: "bad", title: "Routing failed", problems: ["No routing found."], action: "Try again" });
  });
});

describe("RouteBar", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    installDesignDom();
  });
  afterEach(() => {
    vi.useRealTimers();
    uninstallNetDom();
  });

  const routing = { ...filledDesign, startedAt: 0, best: null };
  const bar = (now?: () => number) => {
    const on = spies<RouteHandlers>("route", "stopRouting");
    return { on, view: new RouteBar(on, now) };
  };

  it("starts, stops with the best so far, and cancels", () => {
    const { on, view } = bar();
    view.update(stateWith());
    button(view.element, "Route").click();
    expect(on.route).toHaveBeenCalledOnce();
    view.update(stateWith({ routing }));
    expect(button(view.element, "Stop and use best so far").disabled).toBe(true);
    view.update(stateWith({ routing: { ...routing, best: result } }));
    button(view.element, "Stop and use best so far").click();
    button(view.element, "Cancel").click();
    expect(on.stopRouting.mock.calls).toEqual([[true], [false]]);
  });

  it("counts the seconds only while routing", () => {
    let now = 0;
    const { view } = bar(() => now);
    view.update(stateWith({ routing }));
    now = 3000;
    vi.advanceTimersByTime(1000);
    expect(find(view.element, ".route-title").textContent).toBe("Routing, 3 s");
    view.update(stateWith());
    expect(vi.getTimerCount()).toBe(0);
  });

  it("hands the focus on when the button that had it goes away", () => {
    const { view } = bar();
    view.update(stateWith());
    (button(view.element, "Route") as any).focus();
    view.update(stateWith({ routing }));
    expect((document.activeElement as any).textContent).toBe("Cancel");
    view.update(stateWith({ routed }));
    expect((document.activeElement as any).textContent).toBe("Route again");
  });

  it("shows why the routing failed", () => {
    const { view } = bar();
    view.update(stateWith({ routeError: "no way through" }));
    expect(textOf(find(view.element, ".route-problems"))).toBe("No way through");
    view.update(stateWith({ routed }));
    expect(find(view.element, ".route-problems").hidden).toBe(true);
  });
});

describe("circuitNote", () => {
  const note = (partial: Partial<DesignState> = {}): string => circuitNote(stateWith(partial));

  it("says nothing without parts", () => {
    expect(note({ current: null })).toBe("");
    expect(note({ current: emptyDesign })).toBe("");
  });

  it("counts the parts and says how far the routing is", () => {
    expect(note()).toBe("13 parts, not routed");
    expect(note({ routing: { ...filledDesign, startedAt: 0, best: null } })).toBe("13 parts, routing");
    expect(note({ routed })).toBe("13 parts, routed");
    expect(note({ routed: { ...routed, result: unverified } })).toBe("13 parts, check failed");
    expect(note({ routed: { ...routed, result: incomplete } })).toBe("13 parts, routing incomplete");
    expect(note({ routed, current: edited })).toBe("12 parts, routing out of date");
    expect(note({ routed, routeError: "no way through" })).toBe("13 parts, routing failed");
  });

  it("counts one part as one", () => {
    const design = { ...filledDesign.design, parts: filledDesign.design.parts.slice(0, 1) };
    expect(note({ current: { ...filledDesign, design } })).toMatch(/^1 part,/);
  });
});
