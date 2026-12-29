import { button, text } from "./design-dom.js";
import { el } from "../ui/dom.js";
import { type CatalogPart, catalog, type Shelf } from "./part-catalog.js";

/** The button that opens the part library, a searchable list on shelves */
export class PartMenu {
  readonly element = el("div", "part-menu");
  private readonly trigger: HTMLButtonElement;
  private readonly panel = el("div", "part-menu-panel");
  private readonly search = el("input", "part-menu-search") as HTMLInputElement;
  private readonly list = el("div", "part-menu-list");
  /** Shelves opened by hand */
  private readonly open = new Set(["Often used"]);
  private picked: string | null = null;

  constructor(private readonly onPick: (footprint: string) => void) {
    this.trigger = button("part-menu-trigger", "Pick a part", () => this.show(this.panel.hidden));
    this.trigger.setAttribute("aria-haspopup", "dialog");
    this.panel.setAttribute("role", "dialog");
    this.panel.setAttribute("aria-label", "Part library");
    this.panel.hidden = true;
    this.search.type = "search";
    this.search.placeholder = "Search by name or package";
    this.search.setAttribute("aria-label", "Search the part library");
    this.search.addEventListener("input", () => this.fill());
    this.panel.append(this.search, this.list);
    this.element.append(this.trigger, this.panel);
    this.panel.addEventListener("keydown", (e) => this.onKey(e));
    document.addEventListener("pointerdown", (e) => {
      if (!this.panel.hidden && !this.element.contains(e.target as Node)) this.show(false);
    });
    this.show(false);
  }

  /** The part that clicks place now, null for none */
  update(footprint: string | null): void {
    this.picked = footprint;
    this.trigger.textContent = footprint ?? "Pick a part";
    this.trigger.classList.toggle("is-active", footprint !== null);
  }

  private show(open: boolean): void {
    this.panel.hidden = !open;
    this.trigger.setAttribute("aria-expanded", String(open));
    if (!open) return;
    this.search.value = "";
    this.fill();
    this.search.focus();
  }

  private onKey(e: KeyboardEvent): void {
    if (e.key === "Escape") {
      e.stopPropagation();
      this.show(false);
      this.trigger.focus();
      return;
    }
    const searching = this.search.value.trim() !== "";
    if (e.key === "Enter" && e.target === this.search) {
      e.preventDefault();
      if (searching) this.list.querySelector<HTMLElement>(".part-row:not(:disabled)")?.click();
      return;
    }
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step === undefined) return;
    e.preventDefault();
    const rows: HTMLElement[] = [this.search, ...this.list.querySelectorAll<HTMLElement>(`${searching ? ".part-row" : "button"}:not(:disabled)`)].filter((row) => row.getClientRects().length > 0);
    const at = rows.indexOf(document.activeElement as HTMLElement);
    rows[Math.min(rows.length - 1, Math.max(0, at + step))]?.focus();
  }

  private fill(): void {
    const searching = this.search.value.trim() !== "";
    const shelves = catalog(this.search.value);
    this.list.replaceChildren(...shelves.map((shelf) => this.shelf(shelf, searching || this.open.has(shelf.label))));
    if (shelves.length === 0) this.list.append(text("p", "part-menu-none", `No part matches "${this.search.value.trim()}".`));
  }

  private shelf({ label, parts }: Shelf, open: boolean): HTMLElement {
    const shelf = el("section", "part-shelf");
    const body = el("div", "part-shelf-body");
    body.hidden = !open;
    const head = button("part-shelf-head", label, () => {
      body.hidden = !body.hidden;
      head.setAttribute("aria-expanded", String(!body.hidden));
      if (body.hidden) this.open.delete(label);
      else this.open.add(label);
    });
    head.setAttribute("aria-expanded", String(open));
    head.append(text("span", "part-shelf-count", String(parts.length)));
    body.append(...parts.map((part) => this.row(part)));
    shelf.append(head, body);
    return shelf;
  }

  private row({ name, note, blocked }: CatalogPart): HTMLElement {
    const row = button("part-row", "", () => {
      this.show(false);
      this.onPick(name);
    });
    row.disabled = blocked !== null;
    row.classList.toggle("is-active", name === this.picked);
    row.append(text("span", "part-row-name", name));
    if (blocked ?? note) row.append(text("span", "part-row-note", blocked === null ? note : `Cannot be wired: ${blocked}`));
    return row;
  }
}
