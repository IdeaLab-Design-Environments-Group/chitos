/** Page side of the router. The WASM core blocks its worker, so stopping it means ending the worker. */
import { AppError, toAppError } from "../core/errors.js";
import type { Design } from "../model/design.js";
import type { RouteResult, TileSet } from "../model/route-result.js";
import { loadFootprints } from "./footprint-files.js";
import type { RouterJob, RouterReply } from "./router-jobs.js";

/** Subset of Worker used here, fakeable in tests. */
export interface RouterWorker {
  postMessage(job: RouterJob): void;
  terminate(): void;
  onmessage: ((e: { data: RouterReply }) => void) | null;
  onerror: ((e: { message: string }) => void) | null;
}

/** The pattern is joined as it is, without one new tiles are made */
export type TilesInput = Pick<Design, "mesh" | "longestEdge" | "maxTiles" | "pattern"> & {
  /** Tiles as designs without a pattern were made on: the core's unfolding, not cut again */
  coreUnfolding?: boolean;
};

/** A job, tiles included, ended by cancel() or by a newer job */
export class RouteStopped extends AppError {
  /** Last result passed to onSolution, null if there was none */
  readonly best: RouteResult | null;

  constructor(best: RouteResult | null) {
    super("pipeline", "Routing was stopped.");
    this.name = "RouteStopped";
    this.best = best;
  }
}

export interface RouterClient {
  /** Ends every job before it */
  tiles(input: TilesInput): Promise<TileSet>;
  route(design: Design, options?: { onSolution?: (result: RouteResult) => void }): Promise<RouteResult>;
  /** Ends the running and waiting jobs, which reject with RouteStopped */
  cancel(): void;
}

interface Pending {
  kind: RouterJob["kind"];
  best: RouteResult | null;
  onSolution?: (result: RouteResult) => void;
  resolve(result: unknown): void;
  reject(err: Error): void;
}

export function createRouterClient(deps: {
  spawn: () => RouterWorker;
  coreUrl: string;
  loadFootprints: (names: readonly string[]) => Promise<Record<string, string>>;
}): RouterClient {
  const { coreUrl } = deps;
  const pending = new Map<number, Pending>();
  let worker: RouterWorker | null = null;
  let lastId = 0;

  const endAll = (errorFor: (job: Pending) => Error): void => {
    if (pending.size === 0) return;
    worker?.terminate();
    worker = null;
    const jobs = [...pending.values()];
    pending.clear();
    for (const job of jobs) job.reject(errorFor(job));
  };

  const cancel = (): void => endAll((job) => new RouteStopped(job.best));

  const receive = (reply: RouterReply): void => {
    const job = pending.get(reply.id);
    if (!job) return;
    if (reply.kind === "solution") {
      job.best = JSON.parse(reply.json) as RouteResult;
      job.onSolution?.(job.best);
      return;
    }
    pending.delete(reply.id);
    if (reply.kind === "error") job.reject(new AppError("pipeline", reply.message));
    else job.resolve(JSON.parse(reply.json));
  };

  const post = (job: RouterJob): void => {
    if (!worker) {
      const started = deps.spawn();
      started.onmessage = ({ data }) => receive(data);
      started.onerror = (e) => {
        if (worker === started) endAll(() => new AppError("pipeline", e.message || "The router worker stopped."));
      };
      worker = started;
    }
    worker.postMessage(job);
  };

  /** Registers a job. Older tiles make way for new ones, and an older route for any job. */
  const begin = <T>(kind: Pending["kind"], send: (id: number) => void, onSolution?: Pending["onSolution"]): Promise<T> => {
    if (kind === "tiles" || [...pending.values()].some((job) => job.kind === "route")) cancel();
    const id = ++lastId;
    return new Promise<T>((resolve, reject) => {
      pending.set(id, { kind, best: null, onSolution, resolve: resolve as (result: unknown) => void, reject });
      send(id);
    });
  };

  return {
    tiles: ({ mesh, longestEdge, maxTiles, pattern, coreUnfolding }) =>
      begin("tiles", (id) => post({ id, kind: "tiles", coreUrl, coreUnfolding, input: JSON.stringify(pattern ? { pattern } : { mesh, longestEdge, maxTiles }) })),
    route: (design, { onSolution } = {}) =>
      begin("route", (id) => {
        deps.loadFootprints(design.parts.map((p) => p.footprint)).then(
          (footprints) => {
            if (!pending.has(id)) return;
            post({ id, kind: "route", coreUrl, input: JSON.stringify(design), footprints: JSON.stringify(footprints) });
          },
          (err: unknown) => {
            pending.get(id)?.reject(toAppError(err, "io"));
            pending.delete(id);
          },
        );
      }, onSolution),
    cancel,
  };
}

export function browserRouterClient(): RouterClient {
  return createRouterClient({
    spawn: () => new Worker(new URL("./router.worker.ts", import.meta.url), { type: "module" }) as unknown as RouterWorker,
    coreUrl: new URL("core/chitos.mjs", document.baseURI).href,
    loadFootprints,
  });
}
