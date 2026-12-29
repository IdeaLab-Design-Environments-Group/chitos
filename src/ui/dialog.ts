import { enterFocusScope } from "./dialog-focus.js";
import { button, el } from "./dom.js";

/** A dialog over the whole app with its button for the header. Escape, the cross and `closesOn` beside it close it. */
export class Dialog {
  readonly trigger: HTMLButtonElement;
  private readonly overlay: HTMLElement;
  private leaveFocus: (() => void) | null = null;

  /** `onOpen` runs before it is shown and may name the control that gets the focus */
  constructor(
    title: string,
    className: string,
    content: readonly HTMLElement[],
    private readonly onOpen: () => HTMLElement | void,
    private readonly onClose: () => void = () => {},
    closesOn: "pointerdown" | "click" = "pointerdown",
  ) {
    this.trigger = button("sim-trigger", title, () => this.open());
    this.trigger.disabled = true;
    const cross = button("sim-modal-close", "×", () => this.close());
    cross.setAttribute("aria-label", "Close");
    this.overlay = el("div", { className: "sim-overlay", hidden: true },
      el("div", { className: `sim-modal ${className}`, role: "dialog", "aria-modal": "true", "aria-label": title },
        el("header", "sim-modal-header", el("h2", "sim-modal-title", title), cross), ...content));
    this.overlay.addEventListener(closesOn, (e) => {
      if (e.target === this.overlay) this.close();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") this.close();
    });
    document.body.append(this.overlay);
  }

  get isOpen(): boolean {
    return !this.overlay.hidden;
  }

  private open(): void {
    const initial = this.onOpen();
    this.overlay.hidden = false;
    this.leaveFocus = enterFocusScope(this.overlay, this.trigger, { trap: true, initial: initial ?? null });
  }

  close(): void {
    if (!this.isOpen) return;
    this.overlay.hidden = true;
    this.onClose();
    this.leaveFocus?.();
  }
}
