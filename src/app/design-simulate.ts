import type { DesignState } from "../design/design-store.js";
import type { NetScene } from "../design/net-scene.js";
import { RouteBar, type RouteHandlers } from "../editor/design-route-bar.js";
import type { PatternTile } from "../schema/design.js";
import { Dialog } from "../ui/dialog.js";
import { button, el } from "../ui/dom.js";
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

/** How long the fold shown on opening takes, ms */
const OPENING_FOLD = 1600;

/** The Simulate dialog: the model folding, and how to thread its cables */
export class SimulateDialog {
  readonly dialog: Dialog;
  private readonly tabs: Readonly<Record<Tab, HTMLButtonElement>> = { fold: this.tabButton("fold", "Fold"), threading: this.tabButton("threading", "Threading") };
  private readonly routeBar: RouteBar;
  private readonly stage = el("div", { className: "simulate-stage", role: "tabpanel" });
  private readonly routePane: HTMLElement;
  private scenes: SimulateScenes = { folded: null, threading: null, outOfDate: false, pattern: null };
  private routing = false;
  private tab: Tab = "fold";
  private view: StageView | null = null;
  private shown: NetScene | null = null;

  constructor(routing: RouteHandlers, private readonly loaders = LOADERS) {
    this.routeBar = new RouteBar(routing);
    this.routePane = el("div", "simulate-route", this.routeBar.element);
    const tabs = el("div", { className: "sim-tabs", role: "tablist" }, this.tabs.fold, this.tabs.threading);
    tabs.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      this.pick(this.tab === "fold" ? "threading" : "fold");
      this.tabs[this.tab].focus();
    });
    this.dialog = new Dialog("Simulate", "simulate", [tabs, this.routePane, this.stage], () => {
      this.pick(this.tab);
      return this.tabs[this.tab];
    }, () => this.clearStage());
    this.dialog.trigger.title = "Fold the model and see how to thread its cables";
  }

  update(scenes: SimulateScenes, state: DesignState): void {
    this.routeBar.update(state);
    this.routing = state.routing !== null;
    this.scenes = scenes;
    this.dialog.trigger.disabled = !scenes.folded;
    this.showScene();
  }

  private tabButton(tab: Tab, title: string): HTMLButtonElement {
    const node = button("sim-tab", title, () => this.pick(tab));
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
    this.stage.append(el("p", "net-note", "Loading the 3D view…"));
    this.loaders[tab]().then(
      (view) => {
        // closed or switched while it was loading
        if (!this.dialog.isOpen || this.tab !== tab || this.view) {
          view.dispose();
          return;
        }
        this.view = view;
        this.stage.replaceChildren(view.element);
        this.showScene();
        this.foldOnce(view);
      },
      () => this.stage.replaceChildren(el("p", "net-note", "The 3D view could not be loaded. Close this and try again.")),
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
