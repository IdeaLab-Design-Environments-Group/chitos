/** Worker side of the router: runs jobs one after another on the WASM core. */
import type { CoreModule } from "./core-module.js";
import { makeTiles } from "./make-tiles.js";

interface JobBase {
  id: number;
  /** Absolute URL of chitos.mjs */
  coreUrl: string;
  /** JSON for the core */
  input: string;
}

export type RouterJob = JobBase & ({ kind: "tiles"; coreUnfolding?: boolean } | { kind: "route"; footprints: string });

export type RouterReply =
  | { id: number; kind: "solution" | "done"; json: string }
  | { id: number; kind: "error"; message: string };

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

export function createJobRunner(
  loadCore: (url: string) => Promise<CoreModule>,
  reply: (reply: RouterReply) => void,
): (job: RouterJob) => Promise<void> {
  let core: Promise<CoreModule> | null = null;

  return async (job) => {
    const { id } = job;
    let ready: CoreModule;
    try {
      ready = await (core ??= loadCore(job.coreUrl));
    } catch (err) {
      core = null;
      reply({ id, kind: "error", message: `The router could not be loaded from ${job.coreUrl}. Run \`npm run wasm\` to build it. (${messageOf(err)})` });
      return;
    }
    try {
      const json = job.kind === "tiles"
        ? makeTiles(ready, job.input, job.coreUnfolding)
        : ready.route(job.input, job.footprints, (solution) => reply({ id, kind: "solution", json: solution }));
      const { error } = JSON.parse(json) as { error?: string };
      reply(error === undefined ? { id, kind: "done", json } : { id, kind: "error", message: error });
    } catch (err) {
      // a crashed WASM instance cannot be used again
      core = null;
      reply({ id, kind: "error", message: `the router stopped: ${messageOf(err)}` });
    }
  };
}
