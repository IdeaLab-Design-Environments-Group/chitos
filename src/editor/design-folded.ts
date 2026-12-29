import type { PatternTile } from "../schema/design.js";
import type { NetScene } from "../design/net-scene.js";
import { text } from "./design-dom.js";
import { el } from "../ui/dom.js";
import type { NetFoldedView } from "../viewer/net-folded-view.js";

export type FoldedLoader = () => Promise<Pick<NetFoldedView, "element" | "setScene">>;

const loadFoldedView: FoldedLoader = async () => new (await import("../viewer/net-folded-view.js")).NetFoldedView();

/** The folded model. Its view comes with three.js, so it is loaded when the first scene is set. */
export class FoldedPane {
  readonly element = el("div", "folded-pane");
  private view: Awaited<ReturnType<FoldedLoader>> | null = null;
  private shown: readonly [NetScene | null, readonly PatternTile[] | null] | null = null;

  constructor(private readonly load: FoldedLoader = loadFoldedView) {
    this.element.append(text("p", "net-note", "Loading the 3D view…"));
  }

  /** `pattern` tells which way up the solid stands */
  setScene(scene: NetScene | null, pattern: readonly PatternTile[] | null): void {
    const first = this.shown === null;
    this.shown = [scene, pattern];
    this.view?.setScene(scene, pattern);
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
