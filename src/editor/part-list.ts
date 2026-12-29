import type { Design } from "../schema/design.js";
import { button, el, keepFocus } from "../ui/dom.js";
import { sideHead } from "./side-parts.js";

/** The placed parts, the selected one marked */
export class PartList {
  private readonly tally = el("span", "el-side-tally");
  private readonly rows = el("div", "part-list");
  readonly element = el("section", "el-side-sect", sideHead("Parts", this.tally), this.rows);
  private shown: string | null = null;

  constructor(private readonly onSelect: (part: string | null) => void) {}

  update({ parts, pads }: Design, selected: string | null, problems: ReadonlyMap<string, string>): void {
    this.tally.textContent = String(parts.length);
    const wired = new Set(pads.map((p) => p.part));
    keepFocus(this.element, () => {
      this.rows.replaceChildren(...parts.map(({ id, footprint }) => {
        const row = button("part-item", "", () => this.onSelect(id === selected ? null : id));
        row.dataset.key = `part ${id}`;
        row.setAttribute("aria-pressed", String(id === selected));
        row.title = footprint;
        row.append(el("span", "part-item-id", id), el("span", "part-item-name", footprint));
        if (problems.has(id)) row.append(el("span", "part-item-problem", "does not fit"));
        else if (!wired.has(id)) row.append(el("span", "part-item-loose", "no net"));
        return row;
      }));
      if (parts.length === 0) this.rows.append(el("p", "el-side-empty", "Pick a part, then click a tile to place it."));
    });
    if (selected !== this.shown) this.rows.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: "nearest" });
    this.shown = selected;
  }
}
