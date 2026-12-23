import { describe, expect, it, vi } from "vitest";
import { AppError } from "../../../src/core/errors.js";
import type { CoreModule } from "../../../src/services/core-module.js";
import { addPart, newDesign } from "../../../src/model/design-commands.js";
import type { RouteResult, TileSet } from "../../../src/model/route-result.js";
import { createRouterClient, RouteStopped, type RouterWorker } from "../../../src/services/router-client.js";
import { loadFootprints } from "../../../src/services/footprint-files.js";
import { createJobRunner, type RouterJob, type RouterReply } from "../../../src/services/router-jobs.js";

const mesh = { vertices: [[0, 0, 0], [1, 0, 0], [0, 1, 0]] as const, faces: [[0, 1, 2]] };
const design = addPart(newDesign("t", mesh), { footprint: "LED_1206", tile: 0, pos: [0, 0], rot: 0 });

/** What a result says is not read by the client */
const result = (objective: number) => ({ version: 2, stats: { objective } }) as unknown as RouteResult;
const tiles = { version: 1, faces: [], joints: [], notes: ["welded"] } as TileSet;

/** Fake worker: jobs are cloned as postMessage does, replies are sent by the test */
class FakeWorker implements RouterWorker {
  onmessage: ((e: { data: RouterReply }) => void) | null = null;
  onerror: ((e: { message: string }) => void) | null = null;
  jobs: RouterJob[] = [];
  terminated = false;
  postMessage(job: RouterJob): void {
    this.jobs.push(structuredClone(job));
  }
  terminate(): void {
    this.terminated = true;
  }
  send(reply: RouterReply): void {
    this.onmessage?.({ data: structuredClone(reply) });
  }
}

function harness() {
  const workers: FakeWorker[] = [];
  const client = createRouterClient({
    spawn: () => {
      const worker = new FakeWorker();
      workers.push(worker);
      return worker;
    },
    coreUrl: "http://app/core/chitos.mjs",
    loadFootprints: async (names) => Object.fromEntries(names.map((n) => [n, `text of ${n}`])),
  });
  return { client, workers };
}

/** Lets the client load footprints and post its job */
const settle = () => new Promise((r) => setTimeout(r, 0));

describe("router client", () => {
  it("starts no worker until there is a job", async () => {
    const { client, workers } = harness();
    client.cancel();
    expect(workers).toHaveLength(0);
    const pending = client.tiles({ mesh, longestEdge: 70, maxTiles: 12 });
    expect(workers).toHaveLength(1);
    const [job] = workers[0]!.jobs;
    expect(job).toMatchObject({ kind: "tiles", coreUrl: "http://app/core/chitos.mjs" });
    expect(JSON.parse(job!.input)).toEqual({ mesh, longestEdge: 70, maxTiles: 12 });
    workers[0]!.send({ id: job!.id, kind: "done", json: JSON.stringify(tiles) });
    expect(await pending).toEqual(tiles);
  });

  it("sends only mesh, size and tile limit when given a whole design", () => {
    const { client, workers } = harness();
    void client.tiles(design);
    expect(Object.keys(JSON.parse(workers[0]!.jobs[0]!.input))).toEqual(["mesh", "longestEdge", "maxTiles"]);
  });

  it("sends the pattern alone when the design has one", () => {
    const { client, workers } = harness();
    const pattern = [{ flat: [[0, 0], [1, 0], [0, 1]], folded: mesh.vertices }] as const;
    void client.tiles({ ...design, pattern });
    expect(JSON.parse(workers[0]!.jobs[0]!.input)).toEqual({ pattern });
  });

  it("asks for the core's own unfolding without telling the core", () => {
    const { client, workers } = harness();
    void client.tiles({ ...design, coreUnfolding: true });
    const [job] = workers[0]!.jobs;
    expect(job).toMatchObject({ kind: "tiles", coreUnfolding: true });
    expect(Object.keys(JSON.parse(job!.input))).toEqual(["mesh", "longestEdge", "maxTiles"]);
  });

  it("routes with the footprints of the design and reports each better solution", async () => {
    const { client, workers } = harness();
    const onSolution = vi.fn();
    const pending = client.route(design, { onSolution });
    await settle();
    const job = workers[0]!.jobs[0]!;
    expect(job).toMatchObject({ kind: "route" });
    expect(JSON.parse(job.input)).toEqual(design);
    expect(JSON.parse(job.kind === "route" ? job.footprints : "")).toEqual({ LED_1206: "text of LED_1206" });
    workers[0]!.send({ id: job.id, kind: "solution", json: JSON.stringify(result(9)) });
    workers[0]!.send({ id: job.id, kind: "solution", json: JSON.stringify(result(7)) });
    expect(onSolution.mock.calls.map(([r]) => (r as RouteResult).stats.objective)).toEqual([9, 7]);
    workers[0]!.send({ id: job.id, kind: "done", json: JSON.stringify(result(6)) });
    expect(await pending).toEqual(result(6));
  });

  it("stops the worker on cancel and hands over the best result so far", async () => {
    const { client, workers } = harness();
    const pending = client.route(design);
    await settle();
    workers[0]!.send({ id: workers[0]!.jobs[0]!.id, kind: "solution", json: JSON.stringify(result(9)) });
    client.cancel();
    const error = await pending.catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RouteStopped);
    expect((error as RouteStopped).best).toEqual(result(9));
    expect(workers[0]!.terminated).toBe(true);

    void client.tiles(design);
    expect(workers).toHaveLength(2);
  });

  it("has no best result when cancelled before the first, even while footprints load", async () => {
    const { client, workers } = harness();
    const pending = client.route(design);
    client.cancel();
    await expect(pending).rejects.toMatchObject({ best: null });
    await settle();
    expect(workers).toHaveLength(0);
  });

  it("ends a running route for new tiles", async () => {
    const { client, workers } = harness();
    const route = client.route(design);
    route.catch(() => {});
    await settle();
    const retiled = client.tiles(design);
    await expect(route).rejects.toBeInstanceOf(RouteStopped);
    expect(workers.map((w) => w.terminated)).toEqual([true, false]);
    workers[1]!.send({ id: workers[1]!.jobs[0]!.id, kind: "done", json: JSON.stringify(tiles) });
    expect(await retiled).toEqual(tiles);
  });

  it("ends older tiles for newer ones, so only the last of three resolves", async () => {
    const { client, workers } = harness();
    const [first, second, third] = [client.tiles(design), client.tiles(design), client.tiles(design)];
    await expect(first).rejects.toBeInstanceOf(RouteStopped);
    await expect(second).rejects.toBeInstanceOf(RouteStopped);
    expect(workers.map((w) => w.terminated)).toEqual([true, true, false]);
    // an answer already on its way from an ended worker counts for nothing
    workers[0]!.send({ id: workers[0]!.jobs[0]!.id, kind: "done", json: JSON.stringify({ ...tiles, notes: ["old"] }) });
    workers[2]!.send({ id: workers[2]!.jobs[0]!.id, kind: "done", json: JSON.stringify(tiles) });
    expect(await third).toEqual(tiles);

    void client.tiles(design).catch(() => {});
    expect(workers).toHaveLength(3);
  });

  it("ends tiles on cancel", async () => {
    const { client, workers } = harness();
    const pending = client.tiles(design);
    client.cancel();
    await expect(pending).rejects.toMatchObject({ name: "RouteStopped", best: null });
    expect(workers[0]!.terminated).toBe(true);
  });

  it("routes after the tiles that are being made", async () => {
    const { client, workers } = harness();
    const making = client.tiles(design);
    const routing = client.route(design);
    await settle();
    expect(workers).toHaveLength(1);
    const [a, b] = workers[0]!.jobs;
    workers[0]!.send({ id: a!.id, kind: "done", json: JSON.stringify(tiles) });
    workers[0]!.send({ id: b!.id, kind: "done", json: JSON.stringify(result(6)) });
    expect(await making).toEqual(tiles);
    expect(await routing).toEqual(result(6));
  });

  it("rejects with the core's message and keeps the worker", async () => {
    const { client, workers } = harness();
    const pending = client.tiles(design);
    workers[0]!.send({ id: workers[0]!.jobs[0]!.id, kind: "error", message: "the mesh has no area" });
    await expect(pending).rejects.toThrow("the mesh has no area");
    await expect(pending).rejects.toBeInstanceOf(AppError);
    void client.tiles(design);
    expect(workers).toHaveLength(1);
  });

  it("rejects every waiting job when the worker breaks, then starts afresh", async () => {
    const { client, workers } = harness();
    const jobs = [client.tiles(design), client.route(design)];
    await settle();
    workers[0]!.onerror!({ message: "script failed" });
    for (const job of jobs) await expect(job).rejects.toThrow("script failed");
    void client.tiles(design);
    expect(workers).toHaveLength(2);
  });

  it("rejects a design with a footprint that is not in the library", async () => {
    const { workers } = harness();
    const client = createRouterClient({ spawn: () => new FakeWorker(), coreUrl: "", loadFootprints });
    await expect(client.route({ ...design, parts: [{ ...design.parts[0]!, footprint: "nope" }] })).rejects.toThrow(/nope/);
    expect(workers).toHaveLength(0);
  });
});

describe("footprint files", () => {
  it("loads only the ones asked for, once each", async () => {
    const texts = await loadFootprints(["LED_1206", "R_1206", "LED_1206"]);
    expect(Object.keys(texts)).toEqual(["LED_1206", "R_1206"]);
    expect(texts.LED_1206).toMatch(/^\(footprint "LED_1206"/);
  });
});

describe("router jobs", () => {
  const core = (over: Partial<CoreModule> = {}): CoreModule => ({
    tiles: () => '{"error":"not asked for"}',
    pattern: (input) => JSON.stringify({ joined: JSON.parse(input) }),
    route: (d, f, onSolution) => {
      onSolution('{"n":1}');
      return JSON.stringify({ d: JSON.parse(d), f: JSON.parse(f) });
    },
    ...over,
  });

  function runner(load: (url: string) => Promise<CoreModule>) {
    const replies: RouterReply[] = [];
    const loader = vi.fn(load);
    return { run: createJobRunner(loader, (r) => replies.push(r)), replies, loader };
  }

  it("runs jobs on one core and passes solutions on", async () => {
    const { run, replies, loader } = runner(async () => core());
    await run({ id: 1, kind: "tiles", coreUrl: "u", input: '{"pattern":[1]}' });
    await run({ id: 2, kind: "route", coreUrl: "u", input: '{"b":2}', footprints: '{"L":"t"}' });
    expect(replies).toEqual([
      { id: 1, kind: "done", json: '{"joined":{"pattern":[1]}}' },
      { id: 2, kind: "solution", json: '{"n":1}' },
      { id: 2, kind: "done", json: '{"d":{"b":2},"f":{"L":"t"}}' },
    ]);
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it("leaves the core's own unfolding uncut when asked for it, but joins a pattern all the same", async () => {
    const { run, replies } = runner(async () => core({ tiles: () => JSON.stringify({ ...tiles, faces: "uncut" }) }));
    await run({ id: 1, kind: "tiles", coreUrl: "u", input: "{}", coreUnfolding: true });
    await run({ id: 2, kind: "tiles", coreUrl: "u", input: '{"pattern":[1]}', coreUnfolding: true });
    expect(replies).toEqual([
      { id: 1, kind: "done", json: JSON.stringify({ ...tiles, faces: "uncut" }) },
      { id: 2, kind: "done", json: '{"joined":{"pattern":[1]}}' },
    ]);
  });

  it("turns an {error} answer into an error", async () => {
    const { run, replies } = runner(async () => core({ tiles: () => '{"error":"no surface left"}' }));
    await run({ id: 1, kind: "tiles", coreUrl: "u", input: "{}" });
    expect(replies).toEqual([{ id: 1, kind: "error", message: "no surface left" }]);
  });

  it("says how to build a missing core, and tries again on the next job", async () => {
    let missing = true;
    const { run, replies } = runner(async () => {
      if (missing) throw new TypeError("Failed to fetch dynamically imported module");
      return core();
    });
    await run({ id: 1, kind: "tiles", coreUrl: "http://app/core/chitos.mjs", input: "{}" });
    missing = false;
    await run({ id: 2, kind: "tiles", coreUrl: "u", input: '{"pattern":[]}' });
    expect(replies[0]).toMatchObject({ id: 1, kind: "error" });
    expect((replies[0] as { message: string }).message).toMatch(/http:\/\/app\/core\/chitos\.mjs.*npm run wasm.*Failed to fetch/);
    expect(replies[1]).toMatchObject({ id: 2, kind: "done" });
  });

  it("loads a fresh core after a crash", async () => {
    const { run, replies, loader } = runner(async () => core({
      tiles: () => {
        throw new WebAssembly.RuntimeError("memory access out of bounds");
      },
    }));
    await run({ id: 1, kind: "tiles", coreUrl: "u", input: "{}" });
    await run({ id: 2, kind: "tiles", coreUrl: "u", input: '{"pattern":[]}' });
    expect(replies[0]).toEqual({ id: 1, kind: "error", message: "the router stopped: memory access out of bounds" });
    expect(replies[1]).toMatchObject({ id: 2, kind: "done" });
    expect(loader).toHaveBeenCalledTimes(2);
  });
});
