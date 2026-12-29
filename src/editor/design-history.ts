import type { DesignState } from "../design/design-store.js";
import { el, iconButton } from "../ui/dom.js";

export interface HistoryHandlers {
  undo(): void;
  redo(): void;
}

export class HistoryButtons {
  private readonly undo: HTMLButtonElement;
  private readonly redo: HTMLButtonElement;
  readonly element: HTMLElement;

  constructor(on: HistoryHandlers) {
    this.undo = iconButton("de-sign", "undo", "Undo", () => on.undo());
    this.redo = iconButton("de-sign", "redo", "Redo", () => on.redo());
    this.element = el("span", "de-history", this.undo, this.redo);
  }

  update({ canUndo, canRedo }: Pick<DesignState, "canUndo" | "canRedo">): void {
    this.undo.disabled = !canUndo;
    this.redo.disabled = !canRedo;
  }
}
