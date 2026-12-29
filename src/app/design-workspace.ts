import { type DesignState, shapeScene } from "../design/design-store.js";
import type { TileSet } from "../schema/route-result.js";
import { button, text, whenChanged } from "../editor/design-dom.js";
import { el } from "../ui/dom.js";
import { NetFlatView } from "../viewer/net-flat-view.js";

export interface WorkspaceHandlers {
  /** The first model could not be opened: try once more */
  retry(): void;
}

/** The middle of the model page: the bare tiles, flat */
export class DesignWorkspace {
  readonly element = el("section", "column viewer-column workspace");
  private readonly flat = new NetFlatView({ toolbar: false });
  private readonly pane = el("div", "workspace-flat");
  private readonly cover = el("div", "workspace-cover");
  private readonly coverText = text("p", "", "");
  private readonly retry: HTMLButtonElement;

  constructor(on: WorkspaceHandlers) {
    const fit = button("de-button workspace-fit", "Fit", () => this.flat.fit());
    fit.title = "Show the whole net";
    this.pane.append(this.flat.element, fit);
    this.retry = button("de-button", "Try again", () => on.retry());
    this.cover.append(this.coverText, this.retry);
    this.element.append(this.pane, this.cover);
  }

  update({ current, busy, status }: DesignState): void {
    this.showTiles(current?.tiles ?? null);
    this.pane.hidden = !current;
    this.cover.hidden = current !== null;
    this.coverText.textContent = busy ? `${busy}…` : status.msg;
    this.retry.hidden = busy !== null || status.kind !== "bad";
  }

  private readonly showTiles = whenChanged((tiles: TileSet | null) => {
    this.flat.setScene(tiles && shapeScene(tiles));
  });
}
