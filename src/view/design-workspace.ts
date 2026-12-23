import type { DesignState } from "../model/design-store.js";
import { shownRoute } from "../model/design-store.js";
import type { NetScene } from "../model/net-scene.js";
import { button, text, whenChanged } from "./design-dom.js";
import { RouteBar, type RouteHandlers } from "./design-route-bar.js";
import { splitPanes } from "./design-split.js";
import { el } from "./dom.js";
import { NetFlatView } from "./net-flat-view.js";
import type { NetFoldedView } from "./net-folded-view.js";
import { line } from "./net-svg.js";

export interface WorkspaceHandlers extends RouteHandlers {
  /** The first model could not be opened: try once more */
  retry(): void;
  openElectronics(): void;
}

const loadFoldedView = async (): Promise<Pick<NetFoldedView, "element" | "setScene">> =>
  new (await import("./net-folded-view.js")).NetFoldedView();

/** The middle of the main page: the flat net beside the folded model */
export class DesignWorkspace {
  readonly element = el("section", "column viewer-column workspace");
  private readonly routeBar: RouteBar;
  private readonly flat = new NetFlatView();
  private readonly foldedPane = el("div", "workspace-folded");
  private readonly panes: HTMLElement;
  private readonly cover = el("div", "workspace-cover");
  private readonly coverText = text("p", "", "");
  private readonly retry: HTMLButtonElement;
  private folded: Pick<NetFoldedView, "element" | "setScene"> | null = null;
  private scene: NetScene | null = null;

  constructor(on: WorkspaceHandlers, loadFolded = loadFoldedView) {
    this.routeBar = new RouteBar(on, { fix: { name: "Open Electronics", open: () => on.openElectronics() } });
    this.panes = splitPanes(this.flat.element, this.foldedPane);
    this.retry = button("de-button", "Try again", () => on.retry());
    this.cover.append(this.coverText, this.retry);
    this.element.append(this.routeBar.element, this.panes, this.cover);
    this.foldedPane.append(text("p", "net-note", "Loading the 3D view…"));
    loadFolded().then(
      (view) => {
        this.folded = view;
        this.foldedPane.replaceChildren(view.element);
        view.setScene(this.scene);
      },
      () => this.foldedPane.replaceChildren(text("p", "net-note", "The 3D view could not be loaded. Reload the page to try again.")),
    );
  }

  update(state: DesignState, scene: NetScene | null): void {
    this.routeBar.update(state);
    this.showScene(scene);
    this.showJoint(scene, state.joint);
    this.panes.classList.toggle("is-stale", shownRoute(state)?.outOfDate ?? false);
    this.panes.hidden = !scene;
    this.cover.hidden = scene !== null;
    const { busy, status } = state;
    this.coverText.textContent = busy ? `${busy}…` : status.msg;
    this.retry.hidden = busy !== null || status.kind !== "bad";
  }

  private readonly showScene = whenChanged((scene: NetScene | null) => {
    this.scene = scene;
    this.flat.setScene(scene);
    this.folded?.setScene(scene);
  });

  /** Both sides of the selected joint, which lie apart at a seam */
  private readonly showJoint = whenChanged((scene: NetScene | null, selected: number | null) => {
    this.flat.overlay.replaceChildren();
    const joint = selected === null ? undefined : scene?.joints[selected];
    if (!scene || !joint) return;
    for (const [face, side] of [[joint.faceA, joint.sideA], [joint.faceB, joint.sideB]] as const) {
      const { flat } = scene.faces.find((f) => f.id === face)!;
      line(flat[side]!, flat[(side + 1) % flat.length]!, { class: "workspace-joint" }, this.flat.overlay);
    }
  });
}
