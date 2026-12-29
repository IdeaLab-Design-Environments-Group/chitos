import { type DesignState, shapeScene } from "../design/design-store.js";
import type { TileSet } from "../schema/route-result.js";
import { button, el, whenChanged } from "../ui/dom.js";
import { NetFlatView } from "../viewer/net-flat-view.js";

/** The middle of the model page: the bare tiles, flat */
export class DesignWorkspace {
  readonly element: HTMLElement;
  private readonly flat = new NetFlatView({ toolbar: false });
  private readonly pane: HTMLElement;
  private readonly cover: HTMLElement;
  private readonly coverText = el("p");
  private readonly retry: HTMLButtonElement;

  /** `onRetry`: the first model could not be opened, try once more */
  constructor(onRetry: () => void) {
    const fit = button("de-button workspace-fit", "Fit", () => this.flat.fit());
    fit.title = "Show the whole net";
    this.pane = el("div", "workspace-flat", this.flat.element, fit);
    this.retry = button("de-button", "Try again", onRetry);
    this.cover = el("div", "workspace-cover", this.coverText, this.retry);
    this.element = el("section", "column workspace", this.pane, this.cover);
  }

  update({ current, busy, status }: DesignState): void {
    this.showTiles(current?.tiles ?? null);
    this.pane.hidden = !current;
    this.cover.hidden = current !== null;
    this.coverText.textContent = busy ? `${busy}…` : status.msg;
    this.retry.hidden = busy !== null || status.kind !== "bad";
  }

  private readonly showTiles = whenChanged((tiles: TileSet | null) => this.flat.setScene(tiles && shapeScene(tiles)));
}
