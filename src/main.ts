import "./styles.css";
import "./styles-net.css";
import "./styles-design.css";
import { DesignController } from "./controller/design-controller.js";
import type { DraftStorage } from "./model/design-io.js";
import { DesignStore, sceneOf, shownRoute, threadingScene } from "./model/design-store.js";
import { recolourNet, removeNet, setJointPins } from "./model/design-commands.js";
import { EXAMPLE_MESHES } from "./model/example-meshes.js";
import { MESH_EXTENSIONS } from "./pipeline/mesh-import.js";
import { browserRouterClient } from "./services/router-client.js";
import { DesignEditor, isTyping } from "./view/design-editor.js";
import { DesignExamples } from "./view/design-examples.js";
import { SimulateDialog } from "./view/design-simulate.js";
import { DesignWorkspace } from "./view/design-workspace.js";
import { downloadBlob } from "./view/dom.js";
import { HeaderActions } from "./view/header-actions.js";
import { installResizableLayout } from "./view/layout.js";
import { ModelPanel } from "./view/model-panel.js";
import { NetLegend } from "./view/net-summary.js";

const app = document.getElementById("app");
if (!app) throw new Error("Missing #app root");

/** Storage is refused altogether in some private windows */
function browserStorage(): DraftStorage {
  try {
    return window.localStorage;
  } catch {
    return { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  }
}

async function fetchFile(path: string): Promise<Uint8Array> {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`Could not load ${path}: ${response.status} ${response.statusText}`);
  return new Uint8Array(await response.arrayBuffer());
}

const store = new DesignStore();
const controller = new DesignController({
  store,
  client: browserRouterClient(),
  storage: browserStorage(),
  fetchFile,
  saveFile: (name, content) => downloadBlob(name, new Blob([content], { type: "application/json" })),
  now: () => Date.now(),
});

const history = { undo: () => controller.undo(), redo: () => controller.redo() };
const routing = { route: () => void controller.route(), stopRouting: (keepBest: boolean) => controller.stopRouting(keepBest) };

const model = new ModelPanel({
  ...history,
  openFile: (file) => void controller.openFile(file),
  save: () => controller.save(),
  setLongestEdge: (mm) => void controller.setLongestEdge(mm),
  setMaxTiles: (count) => void controller.setMaxTiles(count),
  selectJoint: (joint) => store.update({ joint }),
  setPins: (joint, pins) => controller.edit((d) => setJointPins(d, joint, pins)),
}, MESH_EXTENSIONS);
const workspace = new DesignWorkspace({ ...routing, retry: () => void controller.start(), openElectronics: () => editor.page.open() });
app.append(model.element, workspace.element);
installResizableLayout(app, model.element, workspace.element);

const editor = new DesignEditor({
  ...history,
  ...routing,
  selectPart: (part) => store.update({ part }),
  setTool: (tool) => store.update({ tool }),
  placePart: (part) => controller.placePart(part),
  movePart: (part) => controller.movePart(part),
  turnPart: (id, degrees) => controller.turnPart(id, degrees),
  setTurn: (id, rot) => controller.setTurn(id, rot),
  removePart: (id) => controller.removePart(id),
  removeAllParts: () => controller.edit((d) => ({ ...d, parts: [], pads: [] })),
  fill: () => controller.fill(),
  togglePad: (part, pad, net) => controller.togglePad(part, pad, net),
  setPad: (part, pad, net) => controller.setPad(part, pad, net),
  addNet: () => controller.addNet(),
  renameNet: (from, to) => controller.renameNet(from, to),
  recolourNet: (name, color) => controller.edit((d) => recolourNet(d, name, color)),
  removeNet: (name) => controller.edit((d) => removeNet(d, name)),
});
const simulate = new SimulateDialog();
const examples = new DesignExamples(EXAMPLE_MESHES, (example) => void controller.openExample(example));

const header = new HeaderActions();
document.querySelector(".app-header")?.append(header.element);
simulate.mountTrigger(header.workflow);
editor.page.mount(header.workflow, app);
// Export goes here: mount its button in header.workflow and give it the scene below
examples.page.mount(header.library, app);

const legend = new NetLegend();
document.querySelector(".app-legend")?.append(legend.element);

let drawn: readonly unknown[] = [];
let scene: ReturnType<typeof sceneOf> = null;
store.subscribe((state) => {
  const parts = [state.current, state.routing?.best, state.routed];
  if (parts.some((part, i) => part !== drawn[i]) || drawn.length === 0) {
    drawn = parts;
    scene = sceneOf(state);
    legend.setScene(scene);
    simulate.update({ folded: scene, threading: threadingScene(state), outOfDate: shownRoute(state)?.outOfDate ?? false });
  }
  model.update(state);
  workspace.update(state, scene);
  editor.update(state, scene);
});

document.addEventListener("keydown", (e) => {
  if (!(e.metaKey || e.ctrlKey) || e.altKey || isTyping(e.target) || simulate.isOpen) return;
  const key = e.key.toLowerCase();
  if (key !== "z" && key !== "y") return;
  e.preventDefault();
  if (key === "y" || e.shiftKey) history.redo();
  else history.undo();
});
window.addEventListener("pagehide", () => controller.saveDraftNow());

function reportFailure(reason: unknown): void {
  console.error(reason);
  store.setStatus(`Something went wrong: ${reason instanceof Error ? reason.message : String(reason)}`.slice(0, 300), "bad");
}
window.addEventListener("error", (e) => reportFailure(e.error ?? e.message));
window.addEventListener("unhandledrejection", (e) => reportFailure(e.reason));

void controller.start();
