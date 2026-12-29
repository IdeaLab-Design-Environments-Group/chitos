import type { DesignState } from "../design/design-store.js";
import type { PatternTile } from "../schema/design.js";
import type { NetScene } from "../design/net-scene.js";
import { button, text } from "../editor/design-dom.js";
import { RouteBar, type RouteHandlers } from "../editor/design-route-bar.js";
import { enterFocusScope } from "../ui/dialog-focus.js";
import { el } from "../ui/dom.js";
import { prefersReducedMotion } from "../viewer/net-controls.js";

export interface SimulateScenes {
  folded: NetScene | null;
  /** The parts as they were routed */
  threading: NetScene | null;
  /** The design changed since it was routed */
  outOfDate: boolean;
  /** Which way up the solid stands */
  pattern: readonly PatternTile[] | null;
}

type Tab = "fold" | "threading";

export interface StageView {
  element: HTMLElement;
  setScene(scene: NetScene | null, pattern: readonly PatternTile[] | null): void;
  dispose(): void;
  /** Only a view that folds has it. 0 flat, 1 folded */
  setFold?(t: number): void;
}

const LOADERS: Readonly<Record<Tab, () => Promise<StageView>>> = {
  fold: async () => new (await import("../viewer/net-folded-view.js")).NetFoldedView({ viewCube: true }),
  threading: async () => new (await import("../viewer/threading-view.js")).ThreadingView(),
};

const TITLES: Readonly<Record<Tab, string>> = { fold: "Fold", threading: "Threading" };
/** How long the fold shown on opening takes, ms */
const OPENING_FOLD = 1600;

/** The Simulate dialog: the model folding, and how to thread its cables */
export class SimulateDialog {
  private readonly overlay = el("div", "sim-overlay");
  private readonly dialog = el("div", "sim-modal simulate");
  private readonly trigger: HTMLButtonElement;
  private readonly tabs: Readonly<Record<Tab, HTMLButtonElement>>;
  private readonly routeBar: RouteBar;
  private readonly routePane = el("div", "simulate-route");
  private readonly stage = el("div", "simulate-stage");
  private leaveFocus: (() => void) | null = null;
  private scenes: SimulateScenes = { folded: null, threading: null, outOfDate: false, pattern: null };
  private routing = false;
  private tab: Tab = "fold";
  private view: StageView | null = null;
  private shown: NetScene | null = null;

  constructor(routing: RouteHandlers, private readonly loaders = LOADERS) {
    this.routeBar = new RouteBar(routing);
    this.routePane.append(this.routeBar.element);
    this.trigger = button("sim-trigger", "Simulate", () => this.open());
    this.trigger.title = "Fold the model and see how to thread its cables";
    this.trigger.disabled = true;
    this.tabs = { fold: this.tabButton("fold"), threading: this.tabButton("threading") };
    const tabs = el("div", "sim-tabs");
    tabs.setAttribute("role", "tablist");
    tabs.append(this.tabs.fold, this.tabs.threading);
    tabs.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      this.pick(this.tab === "fold" ? "threading" : "fold");
      this.tabs[this.tab].focus();
    });
    const header = el("header", "sim-modal-header");
    const close = button("sim-modal-close", "×", () => this.close());
    close.setAttribute("aria-label", "Close");
    header.append(text("h2", "sim-modal-title", "Simulate"), close);
    this.stage.setAttribute("role", "tabpanel");
    this.dialog.setAttribute("role", "dialog");
    this.dialog.setAttribute("aria-modal", "true");
    this.dialog.setAttribute("aria-label", "Simulate");
    this.dialog.append(header, tabs, this.routePane, this.stage);
    this.overlay.append(this.dialog);
    this.overlay.hidden = true;
    this.overlay.addEventListener("pointerdown", (e) => {
      if (e.target === this.overlay) this.close();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !this.overlay.hidden) this.close();
    });
    document.body.append(this.overlay);
  }

  mountTrigger(header: HTMLElement): void {
    header.append(this.trigger);
  }

  get isOpen(): boolean {
    return !this.overlay.hidden;
  }

  update(scenes: SimulateScenes, state: DesignState): void {
    this.routeBar.update(state);
    this.routing = state.routing !== null;
    this.scenes = scenes;
    this.trigger.disabled = !scenes.folded;
    this.showScene();
  }

  private open(): void {
    this.overlay.hidden = false;
    this.leaveFocus = enterFocusScope(this.dialog, this.trigger, { trap: true, initial: this.tabs[this.tab] });
    this.pick(this.tab);
  }

  private close(): void {
    this.overlay.hidden = true;
    this.clearStage();
    this.leaveFocus?.();
    this.leaveFocus = null;
  }

  private tabButton(tab: Tab): HTMLButtonElement {
    const node = button("sim-tab", TITLES[tab], () => this.pick(tab));
    node.setAttribute("role", "tab");
    return node;
  }

  private clearStage(): void {
    this.view?.dispose();
    this.view = null;
    this.shown = null;
    this.stage.replaceChildren();
  }

  private pick(tab: Tab): void {
    this.tab = tab;
    for (const [key, node] of Object.entries(this.tabs)) {
      node.classList.toggle("is-active", key === tab);
      node.setAttribute("aria-selected", String(key === tab));
      node.tabIndex = key === tab ? 0 : -1;
    }
    this.clearStage();
    this.showRouting();
    this.stage.append(text("p", "net-note", "Loading the 3D view…"));
    this.loaders[tab]().then(
      (view) => {
        // closed or switched while it was loading
        if (this.overlay.hidden || this.tab !== tab || this.view) {
          view.dispose();
          return;
        }
        this.view = view;
        this.stage.replaceChildren(view.element);
        this.showScene();
        this.foldOnce(view);
      },
      () => this.stage.replaceChildren(text("p", "net-note", "The 3D view could not be loaded. Close this and try again.")),
    );
  }

  private showScene(): void {
    this.showRouting();
    const scene = this.tab === "fold" ? this.scenes.folded : this.scenes.threading;
    if (!this.view || scene === this.shown) return;
    this.shown = scene;
    this.view.setScene(scene, this.scenes.pattern);
  }

  /** Threading needs a routing of the design as it is now */
  private showRouting(): void {
    const ready = this.scenes.threading?.result && !this.scenes.outOfDate && !this.routing;
    this.routePane.hidden = this.tab !== "threading" || Boolean(ready);
  }

  /** Folds up from flat, until the user takes over */
  private foldOnce(view: StageView): void {
    if (!view.setFold || prefersReducedMotion()) return;
    let taken = false;
    for (const event of ["pointerdown", "keydown"]) view.element.addEventListener(event, () => (taken = true), { once: true });
    let start: number | null = null;
    const step = (now: number): void => {
      if (taken || this.view !== view) return;
      start ??= now;
      const share = Math.min(1, (now - start) / OPENING_FOLD);
      view.setFold?.(share * share * (3 - 2 * share));
      if (share < 1) requestAnimationFrame(step);
    };
    view.setFold(0);
    requestAnimationFrame(step);
  }
}
