import { enterFocusScope } from "./dialog-focus.js";
import { button, el } from "./dom.js";

/** The page the address names: #/electronics is "electronics", the model page is "" */
export const currentRoute = (): string => location.hash.replace(/^#\/?/, "").trim();

/** A page over the model page, at #/<route>, with its button in the header */
export class Page {
  /** A few words on the page's button */
  readonly note = el("span", "el-nav-note");
  readonly body = el("div", "el-body");
  readonly element: HTMLElement;
  private readonly trigger: HTMLButtonElement;
  private leaveFocus: (() => void) | null = null;

  constructor(private readonly route: string, title: string, private readonly onToggle: (open: boolean) => void = () => {}) {
    this.trigger = button("sim-trigger el-nav", title, () => (this.isOpen ? this.close() : this.open()));
    this.trigger.append(this.note);
    this.element = el("div", { className: "el-page", hidden: true },
      el("div", { className: "el-page-inner", role: "region", "aria-label": title },
        el("header", "el-page-header", button("el-back", "← Model", () => this.close()), el("h2", "el-page-title", title)),
        this.body));
    window.addEventListener("hashchange", () => this.sync());
  }

  get isOpen(): boolean {
    return !this.element.hidden;
  }

  /** Puts the button in the header and the page after the main one */
  mount(header: HTMLElement, main: HTMLElement): void {
    header.append(this.trigger);
    main.after(this.element);
    this.sync();
  }

  open(): void {
    this.go(this.route);
  }

  close(): void {
    this.go("");
  }

  private go(route: string): void {
    location.hash = `#/${route}`;
    // hashchange comes later
    this.sync();
  }

  private sync(): void {
    const open = currentRoute() === this.route;
    if (open === this.isOpen) return;
    this.element.hidden = !open;
    document.body.classList.toggle(`is-${this.route}`, open);
    this.trigger.classList.toggle("is-active", open);
    if (open) {
      this.trigger.setAttribute("aria-current", "page");
      this.leaveFocus = enterFocusScope(this.element, this.trigger);
    } else {
      this.trigger.removeAttribute("aria-current");
      this.leaveFocus?.();
    }
    this.onToggle(open);
  }
}
