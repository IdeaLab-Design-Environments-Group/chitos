import type { PolyMesh } from "../model/design.js";
import type { NetScene } from "../model/net-scene.js";
import { text } from "./design-dom.js";
import { el } from "./dom.js";
import type { NetFoldedView } from "./net-folded-view.js";

export type FoldedLoader = () => Promise<Pick<NetFoldedView, "element" | "setScene">>;

const loadFoldedView: FoldedLoader = async () => new (await import("./net-folded-view.js")).NetFoldedView();

/** The folded model. Its view comes with three.js, so it is loaded when the first scene is set. */
export class FoldedPane {
  readonly element = el("div", "folded-pane");
  private view: Awaited<ReturnType<FoldedLoader>> | null = null;
  private shown: readonly [NetScene | null, PolyMesh | null] | null = null;

  constructor(private readonly load: FoldedLoader = loadFoldedView) {
    this.element.append(text("p", "net-note", "Loading the 3D view…"));
  }

  /** `mesh` is the file the tiles were made from */
  setScene(scene: NetScene | null, mesh: PolyMesh | null): void {
    const first = this.shown === null;
    this.shown = [scene, mesh];
    this.view?.setScene(scene, mesh);
    if (!first) return;
    this.load().then(
      (view) => {
        this.view = view;
        this.element.replaceChildren(view.element);
        view.setScene(...this.shown!);
      },
      () => this.element.replaceChildren(text("p", "net-note", "The 3D view could not be loaded. Reload the page to try again.")),
    );
  }
}
