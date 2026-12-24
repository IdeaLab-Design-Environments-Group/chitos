import type { PolyMesh } from "../model/design.js";
import { type DesignState, shapeScene } from "../model/design-store.js";
import type { TileSet } from "../model/route-result.js";
import { button, text, whenChanged } from "./design-dom.js";
import { type FoldedLoader, FoldedPane } from "./design-folded.js";
import { splitPanes } from "./design-split.js";
import { el } from "./dom.js";
import { NetFlatView } from "./net-flat-view.js";

export interface WorkspaceHandlers {
  /** The first model could not be opened: try once more */
  retry(): void;
}

/** The middle of the model page: the bare tiles, flat and folded */
export class DesignWorkspace {
  readonly element = el("section", "column viewer-column workspace");
  private readonly flat = new NetFlatView({ toolbar: false });
  private readonly folded: FoldedPane;
  private readonly panes: HTMLElement;
  private readonly cover = el("div", "workspace-cover");
  private readonly coverText = text("p", "", "");
  private readonly retry: HTMLButtonElement;

  constructor(on: WorkspaceHandlers, loadFolded?: FoldedLoader) {
    this.folded = new FoldedPane(loadFolded);
    const flatPane = el("div", "workspace-flat");
    const fit = button("de-button workspace-fit", "Fit", () => this.flat.fit());
    fit.title = "Show the whole net";
    flatPane.append(this.flat.element, fit);
    this.panes = splitPanes(flatPane, this.folded.element);
    this.retry = button("de-button", "Try again", () => on.retry());
    this.cover.append(this.coverText, this.retry);
    this.element.append(this.panes, this.cover);
  }

  update({ current, busy, status }: DesignState): void {
    this.showTiles(current?.tiles ?? null, current?.design.mesh ?? null);
    this.panes.hidden = !current;
    this.cover.hidden = current !== null;
    this.coverText.textContent = busy ? `${busy}…` : status.msg;
    this.retry.hidden = busy !== null || status.kind !== "bad";
  }

  private readonly showTiles = whenChanged((tiles: TileSet | null, mesh: PolyMesh | null) => {
    const scene = tiles && shapeScene(tiles);
    this.flat.setScene(scene);
    this.folded.setScene(scene, mesh);
  });
}
