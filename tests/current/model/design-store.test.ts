import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { addNet, addPart, assignPad, movePart, newDesign, recolourNet, removePart, renameNet, setJointPins } from "../../../src/model/design-commands.js";
import { DesignStore, sceneOf, shownRoute, threadingScene, type TiledDesign } from "../../../src/model/design-store.js";
import type { RouteResult, TileSet } from "../../../src/model/route-result.js";

const read = <T>(name: string): T => JSON.parse(readFileSync(new URL(`../fixtures/${name}.json`, import.meta.url), "utf8")) as T;
const tiles = read<TileSet>("tetra-tiles");
const result = read<RouteResult>("tetra-result");
const empty = newDesign("t", { vertices: [[0, 0, 0], [1, 0, 0], [0, 1, 0]], faces: [[0, 1, 2]] });
const lit = assignPad(addPart(empty, { footprint: "LED_1206", tile: 0, pos: [70, 40], rot: 0 }), "D1", "1", "GND");
const tiled = (design = lit, set = tiles): TiledDesign => ({ design, tiles: set });

function opened(design = lit): DesignStore {
  const store = new DesignStore();
  store.open(tiled(design));
  return store;
}

const routedStore = (): DesignStore => {
  const store = opened();
  store.update({ routed: { ...tiled(), result, stoppedEarly: false } });
  return store;
};

describe("DesignStore", () => {
  it("tells subscribers the state at once and after every change", () => {
    const store = new DesignStore();
    const seen = vi.fn();
    const stop = store.subscribe(seen);
    expect(seen).toHaveBeenLastCalledWith(expect.objectContaining({ current: null, canUndo: false }));
    store.setStatus("Saved.", "ok");
    expect(seen).toHaveBeenLastCalledWith(expect.objectContaining({ status: { msg: "Saved.", kind: "ok" } }));
    stop();
    store.setStatus("");
    expect(seen).toHaveBeenCalledTimes(2);
  });

  it("undoes and redoes, tiles included", () => {
    const store = opened(empty);
    const bigger = { ...tiles, notes: ["bigger"] };
    store.commit(tiled(lit));
    store.commit(tiled(lit, bigger));
    expect(store.getState()).toMatchObject({ canUndo: true, canRedo: false });
    store.undo();
    store.undo();
    store.undo();
    expect(store.getState().current).toEqual(tiled(empty));
    expect(store.getState()).toMatchObject({ canUndo: false, canRedo: true });
    store.redo();
    store.redo();
    expect(store.getState().current!.tiles).toBe(bigger);
  });

  it("forgets what was undone once something else is done", () => {
    const store = opened(empty);
    store.commit(tiled(lit));
    store.undo();
    store.commit(tiled(addNet(empty)));
    store.redo();
    expect(store.getState().current!.design.parts).toEqual([]);
    expect(store.getState().canRedo).toBe(false);
  });

  it("clears the status once the design it was about changed", () => {
    const store = routedStore();
    store.setStatus("D1 cannot be turned that way here.", "bad");
    store.commit(tiled(empty));
    expect(store.getState().status.msg).toBe("");
    store.setStatus("Opened it.", "ok");
    store.undo();
    expect(store.getState().status.msg).toBe("");
  });

  it("opens another design unrouted and undoes back to the last one with its routing", () => {
    const store = routedStore();
    store.update({ part: "D1", joint: 1 });
    store.open(tiled(lit, { ...tiles }));
    expect(store.getState()).toMatchObject({ canUndo: true, part: null, joint: null });
    expect(shownRoute(store.getState())).toBeNull();
    store.undo();
    expect(shownRoute(store.getState())).toEqual({ result, outOfDate: false });
  });

  it("drops a selection that is gone", () => {
    const store = opened();
    store.update({ part: "D1", joint: 2, tool: { kind: "wire", net: "PWR" } });
    store.commit(tiled(renameNet(lit, "GND", "Ground")));
    expect(store.getState()).toMatchObject({ part: "D1", joint: 2, tool: { kind: "wire", net: "PWR" } });
    store.commit(tiled(removePart(renameNet(lit, "PWR", "5V"), "D1"), { ...tiles, joints: [] }));
    expect(store.getState()).toMatchObject({ part: null, joint: null, tool: null });
  });
});

describe("shownRoute", () => {
  it("is null until something was routed", () => {
    expect(shownRoute(opened().getState())).toBeNull();
  });

  it.each([
    ["a part moved", movePart(lit, "D1", 0, [71, 40]), true],
    ["a pad changed net", assignPad(lit, "D1", "1", "PWR"), true],
    ["a net was renamed", renameNet(lit, "GND", "Ground"), true],
    ["a joint got more pins", setJointPins(lit, 1, 3), true],
    ["a joint was set to what it gets anyway", setJointPins(lit, 1, 2), false],
    ["a net only changed colour", recolourNet(lit, "GND", "#123456"), false],
    ["a net without pads was added", addNet(lit), false],
    ["a pad was put on its net again", assignPad(lit, "D1", "1", "GND"), false],
  ])("when %s", (_what, design, outOfDate) => {
    const store = routedStore();
    store.commit(tiled(design));
    expect(shownRoute(store.getState())).toEqual({ result, outOfDate });
    store.undo();
    expect(shownRoute(store.getState())!.outOfDate).toBe(false);
  });

  it("hides a routing made on other tiles, until undo brings them back", () => {
    const store = routedStore();
    store.commit(tiled(lit, { ...tiles }));
    expect(shownRoute(store.getState())).toBeNull();
    store.undo();
    expect(shownRoute(store.getState())).not.toBeNull();
  });

  it("shows the best result so far while routing", () => {
    const store = routedStore();
    const best = { ...result, nets: [] };
    store.update({ routing: { ...tiled(), startedAt: 0, best: null } });
    expect(shownRoute(store.getState())!.result).toBe(result);
    store.update({ routing: { ...tiled(), startedAt: 0, best } });
    expect(shownRoute(store.getState())!.result).toBe(best);
  });
});

describe("scenes", () => {
  it("draws the parts where they are now", () => {
    const store = routedStore();
    store.commit(tiled(movePart(lit, "D1", 0, [71, 40])));
    const scene = sceneOf(store.getState())!;
    expect(scene.components[0]!.pos).toEqual([71, 40]);
    expect(scene.colors).toEqual({ PWR: "#ff0000", GND: "#222222" });
    expect(scene.result).toBe(result);
    expect(scene.faces).toBe(tiles.faces);
  });

  it("threads the parts as they were routed", () => {
    const store = routedStore();
    store.commit(tiled(movePart(lit, "D1", 0, [71, 40])));
    expect(threadingScene(store.getState())!.components[0]!.pos).toEqual([70, 40]);
    expect(threadingScene(opened().getState())!.result).toBeNull();
  });

  it("is null without a design", () => {
    expect(sceneOf(new DesignStore().getState())).toBeNull();
    expect(threadingScene(new DesignStore().getState())).toBeNull();
  });
});
