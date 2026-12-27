import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DesignController } from "../../../src/controller/design-controller.js";
import { addNet, addPart, assignPad, newDesign, renameNet, setJointPins } from "../../../src/model/design-commands.js";
import type { Design } from "../../../src/model/design.js";
import { loadDraft, parseDesign, serializeDesign } from "../../../src/model/design-io.js";
import { DesignStore, shownRoute } from "../../../src/model/design-store.js";
import { EXAMPLE_MESHES } from "../../../src/model/example-meshes.js";
import type { RouteResult, TileSet } from "../../../src/model/route-result.js";
import { RouteStopped, type RouterClient, type TilesInput } from "../../../src/services/router-client.js";

const text = (path: string): string => readFileSync(new URL(path, import.meta.url), "utf8");
const tetra = JSON.parse(text("../fixtures/tetra-tiles.json")) as TileSet;
const cube = JSON.parse(text("../fixtures/cube-tiles.json")) as TileSet;
const result = JSON.parse(text("../fixtures/tetra-result.json")) as RouteResult;

const scaled = (set: TileSet, k: number): TileSet => ({
  ...set,
  faces: set.faces.map((f) => ({
    ...f,
    flat: f.flat.map(([x, y]) => [x * k, y * k] as const),
    folded: f.folded.map(([x, y, z]) => [x * k, y * k, z * k] as const),
    offset: [f.offset[0] * k, f.offset[1] * k, f.offset[2] * k] as const,
  })),
  joints: set.joints.map((j) => ({ ...j, length: j.length * k, maxPins: k < 0.5 ? 3 : j.maxPins })),
});

/** Tiles come from the fixtures by face count, or from the pattern; routes wait for the test */
class FakeClient implements RouterClient {
  tilesError: Error | null = null;
  asked: TilesInput[] = [];
  routed: Design | null = null;
  running: { resolve(r: RouteResult): void; reject(e: Error): void; onSolution?: (r: RouteResult) => void; best: RouteResult | null } | null = null;

  async tiles(input: TilesInput): Promise<TileSet> {
    this.cancel();
    this.asked.push(input);
    if (this.tilesError) throw this.tilesError;
    const made = scaled(input.mesh.faces.length === 4 ? tetra : cube, input.longestEdge / 70);
    return input.pattern ? { ...made, faces: made.faces.map((f, i) => ({ ...f, ...input.pattern![i]! })) } : made;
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
      return new Uint8Array(readFileSync(new URL(`../../../public/${path}`, import.meta.url)));
    },
    saveFile: (name, content) => void saved.push([name, content]),
    now: () => 1000,
  });
  return { store, client, storage, saved, fetched, controller, design: () => store.getState().current!.design };
}

const TETRAHEDRON = EXAMPLE_MESHES[0]!;
const settle = (): Promise<unknown> => vi.advanceTimersByTimeAsync(0);
const file = (name: string, content: string | Uint8Array): File => new File([content as BlobPart], name);
const TETRA_OBJ = "v 0 0 0\nv 1 0 0\nv 0 1 0\nv 0 0 1\nf 1 3 2\nf 1 2 4\nf 2 3 4\nf 3 1 4\n";

describe("DesignController", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  describe("opening", () => {
    it("starts with the filled house, unrouted", async () => {
      const { controller, store, fetched, design } = harness();
      await controller.start();
      expect(fetched).toEqual(["examples/house.stl"]);
      expect(design()).toMatchObject({ name: "House", longestEdge: 70 });
      expect(design().parts[0]!.id).toBe("BT1");
      expect(design().parts.length).toBeGreaterThan(1);
      expect(store.getState()).toMatchObject({ canUndo: false, routed: null, busy: null, status: { kind: "ok" } });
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

    it("opens a mesh file without parts, named after the file", async () => {
      const { controller, design } = harness();
      await controller.openFile(file("my tetra.obj", TETRA_OBJ));
      expect(design()).toMatchObject({ name: "my tetra", parts: [], longestEdge: 70, maxTiles: 12 });
    });

    it("opens a saved design with its parts", async () => {
      const { controller, saved, design } = harness();
      await controller.openExample(TETRAHEDRON);
      const before = design();
      controller.save();
      expect(saved[0]![0]).toBe("Tetrahedron.json");
      await controller.openExample(EXAMPLE_MESHES[1]!);
      expect(design().name).toBe("Cube");
      await controller.openFile(file(...saved[0]!));
      expect(design()).toEqual(before);
    });

    it("opens a Traceform 1.0 example in full detail and without parts", async () => {
      const { controller, client, design } = harness();
      await controller.openExample({ ...TETRAHEDRON, maxTiles: 120 });
      expect(client.asked.at(-1)!.maxTiles).toBe(120);
      expect(design()).toMatchObject({ maxTiles: 120, parts: [], pads: [] });
    });

    it.each([
      ["notes.txt", "hello", /notes\.txt is not a mesh file/],
      ["broken.json", "{}", /not a chitos design/],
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
      await controller.openFile(file("edited.json", serializeDesign(before)));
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
      await Promise.all([controller.openExample(EXAMPLE_MESHES[1]!), controller.openFile(file("late.obj", TETRA_OBJ))]);
      await settle();
      expect(design().name).toBe("late");
    });
  });

  describe("keeping the pattern", () => {
    const patternOf = ({ faces }: TileSet) => faces.map(({ flat, folded }) => ({ flat, folded }));
    /** Laid out unlike the tiles made from the mesh */
    const moved = patternOf(tetra).map(({ flat, folded }) => ({ flat: flat.map(([x, y]) => [x + 500, y] as const), folded }));

    it("stores it with the design when tiles are made, as one step", async () => {
      const { controller, store, client, design } = harness();
      await controller.openExample(TETRAHEDRON);
      expect(design().pattern).toEqual(patternOf(tetra));
      expect(store.getState().canUndo).toBe(false);
      void controller.route();
      expect(client.routed!.pattern).toEqual(patternOf(tetra));
    });

    it("opens a saved design on the tiles it was saved with", async () => {
      const { controller, client, store, design } = harness();
      await controller.openExample(TETRAHEDRON);
      const parts = design().parts.map((p) => ({ ...p, pos: [p.pos[0] + 500, p.pos[1]] as const }));
      const saved = { ...design(), pattern: moved, parts };
      await controller.openFile(file("saved.json", serializeDesign(saved)));
      expect(client.asked.at(-1)!.pattern).toEqual(moved);
      expect(patternOf(store.getState().current!.tiles)).toEqual(moved);
      expect(design()).toEqual(saved);
    });

    it("makes new tiles for a design saved without them, and says to check its parts", async () => {
      const { controller, client, store, design } = harness();
      await controller.openExample(TETRAHEDRON);
      const { pattern: _, ...old } = design();
      await controller.openFile(file("old.json", serializeDesign(old)));
      expect(client.asked.at(-1)!.pattern).toBeUndefined();
      expect(design()).toEqual({ ...old, pattern: patternOf(store.getState().current!.tiles) });
      expect(store.getState().status).toMatchObject({ kind: "bad", msg: expect.stringMatching(/saved without its tiles.*Check where its parts are/) });
      await controller.openFile(file("empty.json", serializeDesign({ ...old, parts: [], pads: [] })));
      expect(store.getState().status).toMatchObject({ kind: "ok" });
    });

    it("restores the draft on it", async () => {
      const first = harness();
      await first.controller.openExample(TETRAHEDRON);
      first.controller.saveDraftNow();
      const again = harness();
      again.storage.items = first.storage.items;
      await again.controller.start();
      expect(again.client.asked[0]!.pattern).toEqual(patternOf(tetra));
    });

    it("makes a new one for another size and goes back to the old one on undo", async () => {
      const { controller, client, design } = harness();
      await controller.openExample(TETRAHEDRON);
      await controller.setLongestEdge(140);
      expect(client.asked.at(-1)!.pattern).toBeUndefined();
      expect(design().pattern).toEqual(patternOf(scaled(tetra, 2)));
      controller.undo();
      expect(design().pattern).toEqual(patternOf(tetra));
    });
  });

  describe("changing the size", () => {
    it("makes the tiles again and moves the parts with them, in one undo step", async () => {
      const { controller, client, store, design } = harness();
      await controller.openExample(TETRAHEDRON);
      const before = design();
      await controller.setLongestEdge(140);
      expect(client.asked.at(-1)).toMatchObject({ longestEdge: 140, maxTiles: 12 });
      expect(design().parts[1]!.pos[0]).toBeCloseTo(2 * before.parts[1]!.pos[0], 6);
      expect(store.getState().canUndo).toBe(true);
      controller.undo();
      expect(design()).toBe(before);
      expect(store.getState().current!.tiles.joints[0]!.length).toBeCloseTo(70);
    });

    it("says which parts were removed and which no longer fit", async () => {
      const { controller, client, store, design } = harness();
      await controller.openExample(TETRAHEDRON);
      client.tiles = async () => ({ ...tetra, faces: tetra.faces.slice(0, 2), joints: [] });
      await controller.setMaxTiles(2);
      expect(design().parts.map((p) => p.id)).toEqual(["BT1", "D1", "D2", "D3", "D4", "D5", "D6"]);
      expect(store.getState().status).toEqual({ kind: "bad", msg: "Removed 6 parts whose place is gone: D7, D8, D9, D10, D11 and D12. Undo brings them back." });
      client.tiles = async () => scaled({ ...tetra, faces: tetra.faces.slice(0, 2) }, 0.5);
      await controller.setLongestEdge(35);
      expect(store.getState().status).toEqual({ kind: "bad", msg: "BT1, D1, D2 and D3 no longer fit: move or remove them in Electronics." });
    });

    it("names every removed part, however many", async () => {
      const { controller, client, store, design } = harness();
      await controller.openExample(TETRAHEDRON);
      const before = design().parts.map((p) => p.id);
      client.tiles = async () => ({ ...tetra, faces: tetra.faces.slice(1, 2), joints: [] });
      await controller.setMaxTiles(1);
      const removed = before.filter((id) => !design().parts.some((p) => p.id === id));
      expect(removed).toHaveLength(9);
      const { msg } = store.getState().status;
      expect(removed.filter((id) => !new RegExp(`\\b${id}\\b`).test(msg))).toEqual([]);
    });

    it("says nothing when making tiles was stopped", async () => {
      const { controller, client, store } = harness();
      await controller.openExample(TETRAHEDRON);
      client.tilesError = new RouteStopped(null);
      await controller.setLongestEdge(90);
      expect(store.getState()).toMatchObject({ busy: null, status: { kind: "ok" } });
    });

    it("lowers pin counts that no longer fit", async () => {
      const { controller, design } = harness();
      await controller.openExample(TETRAHEDRON);
      controller.edit((d) => setJointPins(d, 0, 5));
      await controller.setLongestEdge(30);
      expect(design().jointPins[0]).toBe(3);
    });

    it("refuses sizes that make no sense", async () => {
      const { controller, store, client, design } = harness();
      await controller.openExample(TETRAHEDRON);
      const before = design();
      await controller.setLongestEdge(Number.NaN);
      expect(store.getState().status).toEqual({ kind: "bad", msg: "The longest edge must be more than 0 mm." });
      expect(design()).toBe(before);
      expect(client.asked).toHaveLength(1);
    });

    it("keeps an edit made while the tiles were being made", async () => {
      const { controller, design } = harness();
      await controller.openExample(TETRAHEDRON);
      const resizing = controller.setLongestEdge(140);
      controller.edit((d) => addNet(d, "DATA"));
      await resizing;
      expect(design().longestEdge).toBe(140);
      expect(design().nets.at(-1)!.name).toBe("DATA");
    });
  });

  describe("while tiles take long to make", () => {
    /** As the real client: a newer request ends the older one */
    const slow = async () => {
      const h = harness();
      await h.controller.openExample(TETRAHEDRON);
      let waiting: { input: TilesInput; resolve(set: TileSet): void; reject(err: Error): void } | null = null;
      h.client.tiles = (input) => {
        waiting?.reject(new RouteStopped(null));
        return new Promise((resolve, reject) => (waiting = { input, resolve, reject }));
      };
      const finish = async (): Promise<void> => {
        const { input, resolve } = waiting!;
        waiting = null;
        resolve(scaled(tetra, input.longestEdge / 70));
        await settle();
      };
      return { ...h, finish, asked: () => waiting?.input };
    };

    it("says nothing about a request that a newer one ended", async () => {
      const { controller, store, finish, design } = await slow();
      void controller.setLongestEdge(90);
      void controller.setLongestEdge(100);
      await settle();
      expect(store.getState()).toMatchObject({ busy: "Making the tiles", status: { kind: "ok" } });
      await finish();
      expect(design().longestEdge).toBe(100);
      expect(store.getState()).toMatchObject({ busy: null, status: { kind: "ok" } });
    });

    it("keeps a size asked for before the last one was made", async () => {
      const { controller, finish, design } = await slow();
      void controller.setLongestEdge(90);
      void controller.setMaxTiles(20);
      await finish();
      expect(design()).toMatchObject({ longestEdge: 90, maxTiles: 20 });
      void controller.setMaxTiles(30);
      await finish();
      expect(design()).toMatchObject({ longestEdge: 90, maxTiles: 30 });
    });

    it("forgets a size asked for when another model is opened", async () => {
      const { controller, finish, design, asked } = await slow();
      void controller.setLongestEdge(90);
      void controller.openFile(file("late.obj", TETRA_OBJ));
      await vi.waitFor(() => expect(asked()!.longestEdge).toBe(70));
      await finish();
      expect(design()).toMatchObject({ name: "late", longestEdge: 70 });
      void controller.setMaxTiles(20);
      await finish();
      expect(design()).toMatchObject({ longestEdge: 70, maxTiles: 20 });
    });

    it("does not route the tiles that are about to go", async () => {
      const { controller, client, finish } = await slow();
      void controller.setLongestEdge(90);
      void controller.route();
      expect(client.running).toBeNull();
      await finish();
      void controller.route();
      expect(client.running).not.toBeNull();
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
      client.running!.reject(new Error("no way from D1 to BT1"));
      await done;
      expect(store.getState()).toMatchObject({ routing: null, routed: null, routeError: "No way from D1 to BT1." });
    });

    it("ends when the tiles are made again", async () => {
      const { client, controller, store, done } = await routing();
      client.solution(result);
      await controller.setLongestEdge(80);
      await done;
      expect(store.getState()).toMatchObject({ routing: null, routed: null });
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
      const { controller, storage, design } = harness();
      await controller.openExample(TETRAHEDRON);
      controller.edit((d) => addNet(d, "A"));
      await vi.runAllTimersAsync();
      expect(loadDraft(storage)!.nets.at(-1)!.name).toBe("A");
      controller.edit((d) => addNet(d, "B"));
      controller.saveDraftNow();
      expect(loadDraft(storage)).toEqual(parseDesign(serializeDesign(design())));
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
