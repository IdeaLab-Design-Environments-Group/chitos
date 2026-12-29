import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DesignController } from "../../src/app/design-controller.js";
import { addNet, addPart, assignPad, newDesign, renameNet, setJointPins } from "../../src/design/design-commands.js";
import type { Design, PatternTile } from "../../src/schema/design.js";
import { loadDraft, parseDesign, serializeDesign } from "../../src/design/design-io.js";
import { DesignStore, shownRoute } from "../../src/design/design-store.js";
import { CIRCUIT_EXAMPLES, TRACEFORM_1_EXAMPLES } from "../../src/design/examples.js";
import type { RouteResult, TileSet } from "../../src/schema/route-result.js";
import type { MadeTiles } from "../../src/engine/make-tiles.js";
import { RouteStopped, type RouterClient, type TilesInput } from "../../src/engine/router-client.js";
import { joined } from "../fixtures/joined-tiles.js";

const text = (path: string): string => readFileSync(new URL(path, import.meta.url), "utf8");
const tetra = JSON.parse(text("../fixtures/tetra-tiles.json")) as TileSet;
const cube = JSON.parse(text("../fixtures/cube-tiles.json")) as TileSet;
/** Without the minus of -0, which JSON drops */
const result = JSON.parse(JSON.stringify(JSON.parse(text("../fixtures/tetra-result.json")))) as RouteResult;

const patternOf = ({ faces }: TileSet): PatternTile[] => faces.map(({ flat, folded }) => ({ flat, folded }));

/** A mesh becomes a fixture by its face count, a pattern is joined; routes wait for the test */
class FakeClient implements RouterClient {
  tilesError: Error | null = null;
  asked: TilesInput[] = [];
  routed: Design | null = null;
  running: { resolve(r: RouteResult): void; reject(e: Error): void; onSolution?: (r: RouteResult) => void; best: RouteResult | null } | null = null;

  async tiles(input: TilesInput): Promise<MadeTiles> {
    this.cancel();
    this.asked.push(input);
    if (this.tilesError) throw this.tilesError;
    const pattern = "pattern" in input ? input.pattern : patternOf(input.mesh.faces.length === 4 ? tetra : cube);
    return { tiles: joined(pattern), pattern };
  }

  route(design: Design, { onSolution }: { onSolution?: (r: RouteResult) => void } = {}): Promise<RouteResult> {
    this.routed = design;
    return new Promise((resolve, reject) => (this.running = { resolve, reject, onSolution, best: null }));
  }

  solution(best: RouteResult): void {
    this.running!.best = best;
    this.running!.onSolution!(best);
  }

  cancel(): void {
    this.running?.reject(new RouteStopped(this.running.best));
    this.running = null;
  }
}

class FakeStorage {
  items = new Map<string, string>();
  full = false;
  getItem = (key: string): string | null => this.items.get(key) ?? null;
  setItem = (key: string, value: string): void => {
    if (this.full) throw new Error("quota");
    this.items.set(key, value);
  };
}

function harness() {
  const store = new DesignStore();
  const client = new FakeClient();
  const storage = new FakeStorage();
  const saved: [string, string][] = [];
  const fetched: string[] = [];
  const controller = new DesignController({
    store, client, storage,
    fetchFile: async (path) => {
      fetched.push(path);
      return new Uint8Array(readFileSync(new URL(`../../public/${path}`, import.meta.url)));
    },
    saveFile: (name, content) => void saved.push([name, content]),
    now: () => 1000,
  });
  return { store, client, storage, saved, fetched, controller, design: () => store.getState().current!.design };
}

const TETRAHEDRON = CIRCUIT_EXAMPLES[0]!;
const settle = (): Promise<unknown> => vi.advanceTimersByTimeAsync(0);
const file = (name: string, content: string | Uint8Array): File => new File([content as BlobPart], name);
const TETRA_OBJ = "v 0 0 0\nv 1 0 0\nv 0 1 0\nv 0 0 1\nf 1 3 2\nf 1 2 4\nf 2 3 4\nf 3 1 4\n";

describe("DesignController", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("location", { hash: "#/electronics" });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  describe("opening", () => {
    it("starts with the filled house, routed", async () => {
      const { controller, store, fetched, design } = harness();
      await controller.start();
      expect(fetched).toEqual(["examples/house.fkld"]);
      expect(design()).toMatchObject({ name: "House" });
      expect(design().parts[0]!.id).toBe("BT1");
      expect(design().parts.length).toBeGreaterThan(1);
      expect(store.getState()).toMatchObject({ canUndo: false, busy: null, status: { kind: "ok" } });
      expect(shownRoute(store.getState())).toMatchObject({ outOfDate: false, result: { verification: { ok: true } } });
    });

    it("restores the draft without a word about it", async () => {
      const first = harness();
      await first.controller.openExample(TETRAHEDRON);
      first.controller.edit((d) => addNet(d, "DATA"));
      await vi.runAllTimersAsync();
      const second = harness();
      second.storage.items = first.storage.items;
      await second.controller.start();
      expect(second.fetched).toEqual([]);
      expect(second.design()).toEqual(first.design());
    });

    it("opens the example when the draft is damaged and says so", async () => {
      const { controller, storage, store, design } = harness();
      storage.items.set("chitos.draft", "{");
      await controller.start();
      expect(design().name).toBe("House");
      expect(store.getState().status.msg).toMatch(/^The last draft could not be opened/);
    });

    it("opens a mesh file without parts, named after the file, 70 mm large and with at most 12 tiles", async () => {
      const { controller, client, design } = harness();
      await controller.openFile(file("my tetra.obj", TETRA_OBJ));
      expect(design()).toMatchObject({ name: "my tetra", parts: [], pattern: patternOf(tetra) });
      expect(client.asked).toEqual([expect.objectContaining({ longestEdge: 70, maxTiles: 12 })]);
    });

    it("opens a saved design with its parts", async () => {
      const { controller, saved, design } = harness();
      await controller.openExample(TETRAHEDRON);
      const before = design();
      controller.save();
      expect(saved[0]![0]).toBe("Tetrahedron.fkld");
      await controller.openExample(CIRCUIT_EXAMPLES[1]!);
      expect(design().name).toBe("Cube");
      await controller.openFile(file(...saved[0]!));
      expect(design()).toEqual(before);
    });

    it("opens a Traceform 1.0 example in full detail and without parts", async () => {
      const { controller, design } = harness();
      await controller.openExample(TRACEFORM_1_EXAMPLES.find((e) => e.slug === "bat-body")!);
      expect(design()).toMatchObject({ name: "Bat body", parts: [], pads: [] });
      expect(design().pattern.length).toBeGreaterThan(12);
    });

    it.each([
      ["notes.txt", "hello", /notes\.txt is not a mesh file/],
      ["broken.json", "{}", /Broken is not an FKLD file/],
      ["empty.stl", "", /Could not read empty\.stl/],
    ])("keeps the open design when %s cannot be read", async (name, content, message) => {
      const { controller, store, design } = harness();
      await controller.openExample(TETRAHEDRON);
      const before = design();
      await controller.openFile(file(name, content));
      expect(design()).toBe(before);
      expect(store.getState()).toMatchObject({ busy: null, status: { kind: "bad", msg: expect.stringMatching(message) } });
    });

    it("keeps the open design when the core refuses a saved one, and says why", async () => {
      const { controller, client, store, design } = harness();
      await controller.openExample(TETRAHEDRON);
      const before = design();
      client.tilesError = new Error("pattern: tiles 1 and 2 overlap when flat");
      await controller.openFile(file("edited.fkld", serializeDesign(before, store.getState().current!.tiles)));
      expect(design()).toBe(before);
      expect(store.getState()).toMatchObject({ busy: null, status: { kind: "bad", msg: "Pattern: tiles 1 and 2 overlap when flat." } });
    });

    it("shows why tiles could not be made and can try again", async () => {
      const { controller, store, client } = harness();
      client.tilesError = new Error("the router could not be loaded");
      await controller.openExample(TETRAHEDRON);
      expect(store.getState()).toMatchObject({ current: null, busy: null, status: { kind: "bad", msg: "The router could not be loaded." } });
      client.tilesError = null;
      await controller.openExample(TETRAHEDRON);
      expect(store.getState().current).not.toBeNull();
    });

    it("lets the last file opened win", async () => {
      const { controller, design } = harness();
      await Promise.all([controller.openExample(CIRCUIT_EXAMPLES[1]!), controller.openFile(file("late.obj", TETRA_OBJ))]);
      await settle();
      expect(design().name).toBe("late");
    });
  });

  describe("saving", () => {
    const routed = async () => {
      const h = harness();
      await h.controller.openExample(TETRAHEDRON);
      const done = h.controller.route();
      h.client.running!.resolve(result);
      await done;
      return h;
    };

    it("opens a saved design on the tiles it was saved with, with its connectors", async () => {
      const { controller, client, saved, design } = harness();
      await controller.openExample(TETRAHEDRON);
      controller.edit((d) => setJointPins(setJointPins(d, 1, 3), 4, 5));
      const before = design();
      controller.save();
      await controller.openExample(CIRCUIT_EXAMPLES[1]!);
      await controller.openFile(file(...saved[0]!));
      expect(client.asked.at(-1)).toEqual({ pattern: before.pattern });
      expect(design()).toEqual(before);
    });

    it("keeps the routing with the design", async () => {
      const { controller, saved, store } = await routed();
      controller.save();
      await controller.openFile(file(...saved[0]!));
      expect(shownRoute(store.getState())).toEqual({ result, outOfDate: false });
    });

    it("leaves out a routing that is out of date", async () => {
      const { controller, saved, store } = await routed();
      controller.turnPart("D1", 90);
      controller.save();
      await controller.openFile(file(...saved[0]!));
      expect(shownRoute(store.getState())).toBeNull();
    });
  });

  describe("editing", () => {
    it("says what a refused edit was about and changes nothing", async () => {
      const { controller, store, design } = harness();
      await controller.openExample(TETRAHEDRON);
      const before = design();
      controller.edit((d) => renameNet(d, "PWR", "GND"));
      expect(design()).toBe(before);
      expect(store.getState().status).toEqual({ kind: "bad", msg: 'There is already a net called "GND".' });
      controller.edit((d) => d);
      expect(store.getState().canUndo).toBe(false);
    });

    it("places a part, selects it and keeps the tool for the next one", async () => {
      const { controller, store, design } = harness();
      await controller.openFile(file("t.obj", TETRA_OBJ));
      store.update({ tool: { kind: "place", footprint: "LED_1206", rot: 30 } });
      controller.placePart({ id: "", footprint: "LED_1206", tile: 0, pos: [35, 20], rot: 30 });
      expect(design().parts).toEqual([{ id: "D1", footprint: "LED_1206", tile: 0, pos: [35, 20], rot: 30 }]);
      expect(store.getState()).toMatchObject({ part: "D1", tool: { kind: "place" } });
    });

    it("moves a part in one step", async () => {
      const { controller, design } = harness();
      await controller.openFile(file("t.obj", TETRA_OBJ));
      controller.placePart({ id: "", footprint: "LED_1206", tile: 0, pos: [35, 20], rot: 0 });
      controller.movePart({ id: "D1", footprint: "LED_1206", tile: 0, pos: [70, 30], rot: 90 });
      expect(design().parts[0]).toMatchObject({ pos: [70, 30], rot: 90 });
      controller.undo();
      expect(design().parts[0]).toMatchObject({ pos: [35, 20], rot: 0 });
    });

    it("turns a part to where it fits, or says why it cannot", async () => {
      const { controller, store, design } = harness();
      await controller.openFile(file("t.obj", TETRA_OBJ));
      // along the first tile's lower edge, 1.6 mm inside it
      controller.placePart({ id: "", footprint: "LED_1206", tile: 0, pos: [35, 1.6], rot: 0 });
      controller.setTurn("D1", 45);
      expect(store.getState().status).toEqual({ kind: "bad", msg: "D1 cannot be turned that way here: off the tile." });
      expect(design().parts[0]!.rot).toBe(0);
      controller.turnPart("D1", 90);
      expect(design().parts[0]!.rot).toBe(180);
      controller.setTurn("D1", 5);
      expect(design().parts[0]!.rot).toBeCloseTo(5, 9);
    });

    it("puts a pad on a net, and off it the second time", async () => {
      const { controller, design } = harness();
      await controller.openFile(file("t.obj", TETRA_OBJ));
      controller.placePart({ id: "", footprint: "LED_1206", tile: 0, pos: [35, 20], rot: 0 });
      controller.togglePad("D1", "1", "GND");
      controller.togglePad("D1", "1", "PWR");
      expect(design().pads).toEqual([{ part: "D1", pad: "1", net: "PWR" }]);
      controller.togglePad("D1", "1", "PWR");
      expect(design().pads).toEqual([]);
    });

    it("keeps a net open while it is renamed", async () => {
      const { controller, store, design } = harness();
      await controller.openExample(TETRAHEDRON);
      controller.addNet();
      expect(store.getState().tool).toEqual({ kind: "wire", net: "N1" });
      expect(controller.renameNet("N1", " DATA ")).toBe(true);
      expect(design().nets.at(-1)!.name).toBe("DATA");
      expect(store.getState().tool).toEqual({ kind: "wire", net: "DATA" });
      expect(controller.renameNet("DATA", "GND")).toBe(false);
      expect(store.getState().tool).toEqual({ kind: "wire", net: "DATA" });
    });

    it("fills the tiles and says so", async () => {
      const { controller, store, design } = harness();
      await controller.openFile(file("t.obj", TETRA_OBJ));
      controller.fill();
      expect(design().parts).toHaveLength(13);
      expect(store.getState().status).toEqual({ kind: "ok", msg: "Placed 12 LEDs and a coin cell." });
    });
  });

  describe("routing", () => {
    const routing = async () => {
      const h = harness();
      await h.controller.openExample(TETRAHEDRON);
      const done = h.controller.route();
      await settle();
      return { ...h, done };
    };

    it("never starts by itself, and shows the clock and the best so far", async () => {
      const h = harness();
      await h.controller.openExample(TETRAHEDRON);
      h.controller.edit((d) => addNet(d));
      expect(h.client.running).toBeNull();
      void h.controller.route();
      expect(h.store.getState().routing).toMatchObject({ startedAt: 1000, best: null });
      h.client.solution(result);
      expect(h.store.getState().routing!.best).toBe(result);
      expect(shownRoute(h.store.getState())).toEqual({ result, outOfDate: false });
    });

    it("keeps the finished result", async () => {
      const { client, store, done } = await routing();
      client.running!.resolve(result);
      await done;
      expect(store.getState()).toMatchObject({ routing: null, routed: { result, stoppedEarly: false } });
    });

    it("stops and uses the best so far", async () => {
      const { client, controller, store, done } = await routing();
      client.solution(result);
      controller.stopRouting(true);
      await done;
      expect(store.getState()).toMatchObject({ routing: null, routed: { result, stoppedEarly: true } });
    });

    it("cancels back to the routing there was before", async () => {
      const { client, controller, store, done } = await routing();
      client.running!.resolve(result);
      await done;
      const again = controller.route();
      await settle();
      client.solution({ ...result, nets: [] });
      controller.stopRouting(false);
      await again;
      expect(store.getState()).toMatchObject({ routing: null, routed: { result }, routeError: null });
    });

    it("marks a result out of date when the design changed meanwhile", async () => {
      const { client, controller, store, done } = await routing();
      controller.turnPart("D1", 90);
      client.running!.resolve(result);
      await done;
      expect(shownRoute(store.getState())).toEqual({ result, outOfDate: true });
    });

    it("keeps the router's message when it fails", async () => {
      const { client, store, done } = await routing();
      const { routed } = store.getState();
      client.running!.reject(new Error("no way from D1 to BT1"));
      await done;
      expect(store.getState()).toMatchObject({ routing: null, routed, routeError: "No way from D1 to BT1." });
    });

    it("ends when another model is opened", async () => {
      const { client, controller, store, done } = await routing();
      client.solution(result);
      await controller.openExample(CIRCUIT_EXAMPLES[1]!);
      await done;
      expect(store.getState().routing).toBeNull();
      expect(shownRoute(store.getState())).toMatchObject({ outOfDate: false, result: { faces: store.getState().current!.tiles.faces.map(({ id }) => ({ id })) } });
    });

    it("does not start what cannot be routed, nor twice", async () => {
      const h = harness();
      await h.controller.openFile(file("t.obj", TETRA_OBJ));
      await h.controller.route();
      expect(h.client.running).toBeNull();
      h.controller.fill();
      void h.controller.route();
      await settle();
      const { running } = h.client;
      void h.controller.route();
      expect(h.client.running).toBe(running);
    });
  });

  describe("autosave", () => {
    it("saves shortly after a change, and at once when asked", async () => {
      const { controller, storage, store, design } = harness();
      await controller.openExample(TETRAHEDRON);
      controller.edit((d) => addNet(d, "A"));
      await vi.runAllTimersAsync();
      expect(loadDraft(storage)!.design.nets.at(-1)!.name).toBe("A");
      controller.edit((d) => addNet(d, "B"));
      controller.saveDraftNow();
      const { current, routed } = store.getState();
      expect(loadDraft(storage)).toEqual(parseDesign(serializeDesign(design(), current!.tiles, routed!.result)));
    });

    it("keeps a routing, until it is out of date", async () => {
      const { controller, client, storage } = harness();
      await controller.openFile(file("tetra.obj", TETRA_OBJ));
      controller.fill();
      await vi.runAllTimersAsync();
      expect(loadDraft(storage)!.result).toBeNull();
      const done = controller.route();
      client.running!.resolve(result);
      await done;
      await vi.runAllTimersAsync();
      expect(loadDraft(storage)!.result).toEqual(result);
      controller.turnPart("D1", 90);
      await vi.runAllTimersAsync();
      expect(loadDraft(storage)!.result).toBeNull();
    });

    it("says once that the browser has no room", async () => {
      const { controller, storage, store } = harness();
      storage.full = true;
      await controller.openExample(TETRAHEDRON);
      await vi.runAllTimersAsync();
      expect(store.getState().status.msg).toMatch(/too large to autosave/);
      store.setStatus("");
      controller.edit((d) => addNet(d));
      await vi.runAllTimersAsync();
      expect(store.getState().status.msg).toBe("");
    });
  });

  it("removes a part with its pads", async () => {
    const { controller, design } = harness();
    await controller.openFile(file("t.obj", TETRA_OBJ));
    const before = design();
    controller.edit((d) => assignPad(addPart(d, { footprint: "LED_1206", tile: 0, pos: [35, 20], rot: 0 }), "D1", "1", "GND"));
    controller.removePart("D1");
    expect(design()).toEqual(before);
  });
});
