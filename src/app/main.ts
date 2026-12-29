import "../viewer/styles-net.css";
import "./styles.css";
import "../editor/styles-design.css";
import { DESIGN_EXTENSIONS, type DraftStorage } from "../design/design-io.js";
import { DesignStore, sceneOf, shownRoute, threadingScene } from "../design/design-store.js";
import { BOARD_EXAMPLES, CIRCUIT_EXAMPLES, TRACEFORM_1_EXAMPLES } from "../design/examples.js";
import { DesignEditor, isTyping } from "../editor/design-editor.js";
import { browserRouterClient } from "../engine/router-client.js";
import { MESH_EXTENSIONS } from "../mesh/mesh-import.js";
import { downloadBlob, whenChanged } from "../ui/dom.js";
import { installResizableLayout } from "../ui/layout.js";
import { DesignController } from "./design-controller.js";
import { examplesPage } from "./design-examples.js";
import { DesignExportModal } from "./design-export-modal.js";
import { SimulateDialog, type SimulateScenes } from "./design-simulate.js";
import { DesignWorkspace } from "./design-workspace.js";
import { ModelPanel } from "./model-panel.js";

const place = (id: string): HTMLElement => {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing #${id} root`);
  return node;
};
const app = place("app");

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

const model = new ModelPanel(controller, MESH_EXTENSIONS, DESIGN_EXTENSIONS);
const workspace = new DesignWorkspace(() => void controller.start());
app.append(model.element, workspace.element);
installResizableLayout(app, model.element, workspace.element);

const editor = new DesignEditor(controller);
const simulate = new SimulateDialog(controller);
const exporting = new DesignExportModal();
const examples = examplesPage([
  { title: "Microcontrollers", intro: "Each opens routed. The board plugs into a socket and is powered through its USB port.", examples: BOARD_EXAMPLES },
  { title: "Circuits", intro: "Each opens routed, with LEDs and a coin cell. Simulate shows how to thread it. Point at one to see its flat net. Undo brings your last design back.", examples: CIRCUIT_EXAMPLES },
  { title: "Traceform 1.0 examples", intro: "Each opens in full detail and without parts. Many of their tiles are too small for connectors.", examples: TRACEFORM_1_EXAMPLES },
], (example) => void controller.openExample(example));

const workflow = place("workflow");
workflow.append(simulate.dialog.trigger);
editor.page.mount(workflow, app);
workflow.append(exporting.dialog.trigger);
examples.mount(place("library"), app);

let scenes: SimulateScenes = { folded: null, threading: null, outOfDate: false, pattern: null };
const drawScenes = whenChanged((..._changed: unknown[]) => {
  const state = store.getState();
  const { current } = state;
  const threading = threadingScene(state);
  const outOfDate = shownRoute(state)?.outOfDate ?? false;
  scenes = { folded: sceneOf(state), threading, outOfDate, pattern: current?.design.pattern ?? null };
  exporting.update(current && threading && { design: current.design, scene: threading, stale: outOfDate });
});
store.subscribe((state) => {
  drawScenes(state.current, state.routing?.best, state.routed);
  simulate.update(scenes, state);
  model.update(state);
  workspace.update(state);
  editor.update(state, scenes.folded);
});

document.addEventListener("keydown", (e) => {
  if (!(e.metaKey || e.ctrlKey) || e.altKey || isTyping(e.target) || simulate.dialog.isOpen || exporting.dialog.isOpen) return;
  const key = e.key.toLowerCase();
  if (key !== "z" && key !== "y") return;
  e.preventDefault();
  if (key === "y" || e.shiftKey) controller.redo();
  else controller.undo();
});
window.addEventListener("pagehide", () => controller.saveDraftNow());

function reportFailure(reason: unknown): void {
  console.error(reason);
  store.setStatus(`Something went wrong: ${reason instanceof Error ? reason.message : String(reason)}`.slice(0, 300), "bad");
}
window.addEventListener("error", (e) => reportFailure(e.error ?? e.message));
window.addEventListener("unhandledrejection", (e) => reportFailure(e.reason));

void controller.start();
