import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cableLength } from "../../../src/model/design-checks.js";
import type { DesignState, Routed } from "../../../src/model/design-store.js";
import { RouteBar, type RouteBarOptions, type RouteHandlers, routeReport } from "../../../src/view/design-route-bar.js";
import { all, emptyDesign, filledDesign, find, installDesignDom, result, spies, stateWith, textOf } from "./design-mock.js";
import { button, uninstallNetDom } from "./net-dom.js";

const length = `${cableLength(result).toFixed(0)} mm of cable`;
const routed: Routed = { ...filledDesign, result, stoppedEarly: false };
const edited = { ...filledDesign, design: { ...filledDesign.design, parts: filledDesign.design.parts.slice(1), pads: filledDesign.design.pads.filter((p) => p.part !== filledDesign.design.parts[0]!.id) } };
const unverified = {
  ...result,
  verification: {
    ok: false, shorts: ["PWR touches GND"], messages: ["a pin has no hole"],
    nets: [{ name: "PWR", connected: false, reached: 11, terminals: 13 }, { name: "GND", connected: true, reached: 13, terminals: 13 }],
  },
};
const report = (partial: Partial<DesignState>) => routeReport(stateWith(partial), 65_000)!;

describe("routeReport", () => {
  it("has nothing to say without a design", () => {
    expect(routeReport(stateWith({ current: null }), 0)).toBeNull();
  });

  it("says why a design cannot be routed yet", () => {
    expect(report({ current: emptyDesign })).toMatchObject({ title: "Not routed yet", detail: "There are no parts yet.", blocked: true });
    expect(report({})).toMatchObject({ title: "Not routed yet", detail: "", action: "Route", blocked: false });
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

  it("lists what the check found", () => {
    expect(report({ routed: { ...routed, result: unverified } })).toMatchObject({
      tone: "bad", title: "Routed, but the check failed", problems: ["PWR touches GND", "PWR reaches 11 of 13 pads", "a pin has no hole"],
    });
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
  const bar = (options: RouteBarOptions = {}) => {
    const on = spies<RouteHandlers>("route", "stopRouting");
    return { on, view: new RouteBar(on, options) };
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
    const { view } = bar({ now: () => now });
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

  it("leads to where a design is fixed only when it needs that", () => {
    const open = vi.fn();
    const { view } = bar({ fix: { name: "Open Electronics", open } });
    view.update(stateWith());
    expect(button(view.element, "Open Electronics").hidden).toBe(true);
    view.update(stateWith({ current: emptyDesign }));
    expect(button(view.element, "Open Electronics").hidden).toBe(false);
    button(view.element, "Open Electronics").click();
    expect(open).toHaveBeenCalledOnce();
  });

  it("leaves out what the check found where it is listed beside the bar, but not a failure", () => {
    const { view } = bar({ checkListed: true });
    view.update(stateWith({ routed: { ...routed, result: unverified } }));
    expect(all(view.element, "li")).toHaveLength(0);
    view.update(stateWith({ routeError: "no way through" }));
    expect(textOf(find(view.element, ".route-problems"))).toBe("No way through");
  });
});
