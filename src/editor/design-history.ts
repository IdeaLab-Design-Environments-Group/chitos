import type { DesignState } from "../design/design-store.js";
import { el } from "../ui/dom.js";
import { iconButton } from "./design-dom.js";

export interface HistoryHandlers {
  undo(): void;
  redo(): void;
}

export class HistoryButtons {
  readonly element = el("span", "de-history");
  private readonly undo: HTMLButtonElement;
  private readonly redo: HTMLButtonElement;

  constructor(on: HistoryHandlers) {
    this.undo = iconButton("de-sign", "undo", "Undo", () => on.undo());
    this.redo = iconButton("de-sign", "redo", "Redo", () => on.redo());
    this.element.append(this.undo, this.redo);
  }

  update({ canUndo, canRedo }: Pick<DesignState, "canUndo" | "canRedo">): void {
    this.undo.disabled = !canUndo;
    this.redo.disabled = !canRedo;
  }
}
