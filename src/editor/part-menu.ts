import { button, el } from "../ui/dom.js";
import { type CatalogPart, catalog, type Shelf } from "./part-catalog.js";

/** The button that opens the part library, a searchable list on shelves */
export class PartMenu {
  private readonly trigger = button("part-menu-trigger", "Pick a part", () => this.show(this.panel.hidden));
  private readonly search = el("input", { className: "part-menu-search", type: "search", placeholder: "Search by name or package", "aria-label": "Search the part library" });
  private readonly list = el("div", "part-menu-list");
  private readonly panel = el("div", { className: "part-menu-panel", role: "dialog", "aria-label": "Part library", hidden: true }, this.search, this.list);
  readonly element = el("div", "part-menu", this.trigger, this.panel);
  /** Shelves opened by hand */
  private readonly open = new Set(["Often used"]);
  private picked: string | null = null;

  constructor(private readonly onPick: (footprint: string) => void) {
    this.trigger.setAttribute("aria-haspopup", "dialog");
    this.trigger.setAttribute("aria-expanded", "false");
    this.search.addEventListener("input", () => this.fill());
    this.panel.addEventListener("keydown", (e) => this.onKey(e));
    document.addEventListener("pointerdown", (e) => {
      if (!this.panel.hidden && !this.element.contains(e.target as Node)) this.show(false);
    });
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
    const choices = this.list.querySelectorAll<HTMLElement>(`${searching ? ".part-row" : "button"}:not(:disabled)`);
    const rows: HTMLElement[] = [this.search, ...choices].filter((row) => row.getClientRects().length > 0);
    const at = rows.indexOf(document.activeElement as HTMLElement);
    rows[Math.min(rows.length - 1, Math.max(0, at + step))]?.focus();
  }

  private fill(): void {
    const searching = this.search.value.trim() !== "";
    const shelves = catalog(this.search.value);
    this.list.replaceChildren(...shelves.map((shelf) => this.shelf(shelf, searching || this.open.has(shelf.label))));
    if (shelves.length === 0) this.list.append(el("p", "part-menu-none", `No part matches "${this.search.value.trim()}".`));
  }

  private shelf({ label, parts }: Shelf, open: boolean): HTMLElement {
    const body = el("div", { hidden: !open }, ...parts.map((part) => this.row(part)));
    const head = button("part-shelf-head", label, () => {
      body.hidden = !body.hidden;
      head.setAttribute("aria-expanded", String(!body.hidden));
      if (body.hidden) this.open.delete(label);
      else this.open.add(label);
    });
    head.setAttribute("aria-expanded", String(open));
    head.append(el("span", "part-shelf-count", String(parts.length)));
    return el("section", "", head, body);
  }

  private row({ name, note, blocked }: CatalogPart): HTMLElement {
    const row = button(name === this.picked ? "part-row is-active" : "part-row", "", () => {
      this.show(false);
      this.onPick(name);
    });
    row.disabled = blocked !== null;
    row.append(el("span", "part-row-name", name));
    if (blocked ?? note) row.append(el("span", "part-row-note", blocked === null ? note : `Cannot be wired: ${blocked}`));
    return row;
  }
}
