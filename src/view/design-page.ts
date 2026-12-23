import { button, text } from "./design-dom.js";
import { enterFocusScope } from "./dialog-focus.js";
import { el } from "./dom.js";
import { currentRoute, goToRoute, HOME, onRouteChange } from "./route.js";

/** A page over the model page, at #/<route>, with its button in the header */
export class DesignPage {
  readonly element = el("div", "el-page");
  readonly body = el("div", "el-body");
  private readonly trigger: HTMLButtonElement;
  private leaveFocus: (() => void) | null = null;
  /** Focused when the page opens; the first control if not given */
  private readonly initial: () => HTMLElement | null;

  constructor(private readonly route: string, title: string, { initial = () => null }: { initial?: () => HTMLElement | null } = {}) {
    this.initial = initial;
    this.trigger = button("sim-trigger el-nav", title, () => (this.isOpen ? this.close() : this.open()));
    const inner = el("div", "el-page-inner");
    inner.setAttribute("role", "region");
    inner.setAttribute("aria-label", title);
    const header = el("header", "el-page-header");
    const back = button("el-back", "← Model", () => this.close());
    header.append(back, text("h2", "el-page-title", title));
    inner.append(header, this.body);
    this.element.append(inner);
    this.element.hidden = true;
    onRouteChange(() => this.sync());
  }

  get isOpen(): boolean {
    return !this.element.hidden;
  }

  /** Puts the button in the header and the page after the main one */
  mount(header: HTMLElement, main: HTMLElement): void {
    header.append(this.trigger);
    main.insertAdjacentElement("afterend", this.element);
    this.sync();
  }

  open(): void {
    goToRoute(this.route);
    this.sync();
  }

  close(): void {
    goToRoute(HOME);
    this.sync();
  }

  private sync(): void {
    const open = currentRoute() === this.route;
    if (open === this.isOpen) return;
    this.element.hidden = !open;
    document.body.classList.toggle(`is-${this.route}`, open);
    this.trigger.classList.toggle("is-active", open);
    if (open) this.trigger.setAttribute("aria-current", "page");
    else this.trigger.removeAttribute("aria-current");
    if (open) this.leaveFocus = enterFocusScope(this.element, this.trigger, { initial: this.initial() });
    else {
      this.leaveFocus?.();
      this.leaveFocus = null;
    }
  }
}
