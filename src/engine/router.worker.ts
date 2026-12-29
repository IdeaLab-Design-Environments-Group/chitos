import type { CoreFactory, CoreModule } from "./core-module.js";
import { createJobRunner, type RouterJob, type RouterReply } from "./router-jobs.js";

/** Worker global, narrowed since the project compiles against the DOM lib. */
const scope = self as unknown as {
  onmessage: ((e: MessageEvent<RouterJob>) => void) | null;
  postMessage(reply: RouterReply): void;
};

async function loadCore(url: string): Promise<CoreModule> {
  const { default: create } = (await import(/* @vite-ignore */ url)) as { default: CoreFactory };
  return create({ locateFile: (file) => new URL(file, url).href });
}

const run = createJobRunner(loadCore, (reply) => scope.postMessage(reply));

scope.onmessage = (e) => void run(e.data);
