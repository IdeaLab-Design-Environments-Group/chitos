import "./styles.css";
import "./styles-net.css";
import "./styles-design.css";
import "./styles-export.css";
import { DesignController } from "./controller/design-controller.js";
import type { DraftStorage } from "./model/design-io.js";
import { DesignStore, sceneOf, shownRoute, threadingScene } from "./model/design-store.js";
import { recolourNet, removeNet, setJointPins } from "./model/design-commands.js";
import { DESIGN_EXTENSIONS } from "./model/design-io.js";
import { BOARD_EXAMPLES, CIRCUIT_EXAMPLES, TRACEFORM_1_EXAMPLES } from "./model/examples.js";
import { MESH_EXTENSIONS } from "./pipeline/mesh-import.js";
import { browserRouterClient } from "./services/router-client.js";
import { DesignEditor, isTyping } from "./view/design-editor.js";
import { DesignExamples } from "./view/design-examples.js";
import { DesignExportModal } from "./view/design-export-modal.js";
import { SimulateDialog, type SimulateScenes } from "./view/design-simulate.js";
import { DesignWorkspace } from "./view/design-workspace.js";
import { downloadBlob } from "./view/dom.js";
import { HeaderActions } from "./view/header-actions.js";
import { installResizableLayout } from "./view/layout.js";
import { ModelPanel } from "./view/model-panel.js";

const app = document.getElementById("app");
if (!app) throw new Error("Missing #app root");

/** Storage is refused altogether in some private windows */
function browserStorage(): DraftStorage {
  try {
    return window.localStorage;
  } catch {
    return { getItem: () => null, setItem: () => {} };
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

const history = { undo: () => step(() => controller.undo(), "Undid"), redo: () => step(() => controller.redo(), "Redid") };
const routing = { route: () => void controller.route(), stopRouting: (keepBest: boolean) => controller.stopRouting(keepBest) };

/** On the model page a step that only changed the electronics would go unseen */
function step(go: () => void, did: string): void {
  const before = store.getState().current;
  go();
  const { current } = store.getState();
  if (!editor.page.isOpen && current !== before && current?.tiles === before?.tiles) store.setStatus(`${did} a change to the electronics.`);
}

const model = new ModelPanel({
  ...history,
  openFile: (file) => void controller.openFile(file),
  save: () => controller.save(),
}, MESH_EXTENSIONS, DESIGN_EXTENSIONS);
const workspace = new DesignWorkspace({ retry: () => void controller.start() });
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
  selectJoint: (joint) => store.update({ joint }),
  setPins: (joint, pins) => controller.edit((d) => setJointPins(d, joint, pins)),
  // what was said about the electronics stays there
  closed: () => store.setStatus(""),
});
const simulate = new SimulateDialog(routing);
const exporting = new DesignExportModal();
const examples = new DesignExamples([
  { title: "Circuits", intro: "Each opens routed, with LEDs and a coin cell. Simulate shows how to thread it. Point at one to see its flat net. Undo brings your last design back.", examples: CIRCUIT_EXAMPLES },
  { title: "Microcontrollers", intro: "Each opens routed. The board plugs into a socket and is powered through its USB port.", examples: BOARD_EXAMPLES },
  { title: "Traceform 1.0 examples", intro: "Each opens in full detail and without parts. Many of their tiles are too small for connectors.", examples: TRACEFORM_1_EXAMPLES },
], (example) => void controller.openExample(example));

const header = new HeaderActions();
document.querySelector(".app-header")?.append(header.element);
simulate.mountTrigger(header.workflow);
editor.page.mount(header.workflow, app);
exporting.mountTrigger(header.workflow);
examples.page.mount(header.library, app);

let drawn: readonly unknown[] = [];
let scene: ReturnType<typeof sceneOf> = null;
let simulated: SimulateScenes = { folded: null, threading: null, outOfDate: false, pattern: null };
store.subscribe((state) => {
  const parts = [state.current, state.routing?.best, state.routed];
  if (parts.some((part, i) => part !== drawn[i]) || drawn.length === 0) {
    drawn = parts;
    scene = sceneOf(state);
    const threading = threadingScene(state);
    const outOfDate = shownRoute(state)?.outOfDate ?? false;
    simulated = { folded: scene, threading, outOfDate, pattern: state.current?.design.pattern ?? null };
    exporting.update(state.current && threading && { design: state.current.design, scene: threading, stale: outOfDate });
  }
  simulate.update(simulated, state);
  model.update(state);
  workspace.update(state);
  editor.update(state, scene);
});

document.addEventListener("keydown", (e) => {
  if (!(e.metaKey || e.ctrlKey) || e.altKey || isTyping(e.target) || document.querySelector(".sim-overlay:not([hidden])")) return;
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
