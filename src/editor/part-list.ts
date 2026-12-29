import type { Design } from "../schema/design.js";
import { button, keepFocus, text } from "./design-dom.js";
import { el } from "../ui/dom.js";

/** The placed parts, the selected one marked */
export class PartList {
  readonly element = el("section", "el-side-sect");
  private readonly tally = text("span", "el-side-tally", "");
  private readonly rows = el("div", "part-list");

  private shown: string | null = null;

  constructor(private readonly onSelect: (part: string | null) => void) {
    const head = el("div", "el-side-head");
    head.append(text("h3", "el-side-title", "Parts"), this.tally);
    this.element.append(head, this.rows);
  }

  update({ parts, pads }: Design, selected: string | null, problems: ReadonlyMap<string, string>): void {
    this.tally.textContent = String(parts.length);
    keepFocus(this.element, () => {
      this.rows.replaceChildren(...parts.map(({ id, footprint }) => {
        const row = button("part-item", "", () => this.onSelect(id === selected ? null : id));
        row.dataset.key = `part ${id}`;
        row.setAttribute("aria-pressed", String(id === selected));
        row.title = footprint;
        const problem = problems.get(id);
        const wired = pads.filter((p) => p.part === id).length;
        row.append(text("span", "part-item-id", id), text("span", "part-item-name", footprint));
        if (problem !== undefined) row.append(text("span", "part-item-problem", "does not fit"));
        else if (wired === 0) row.append(text("span", "part-item-loose", "no net"));
        return row;
      }));
      if (parts.length === 0) this.rows.append(text("p", "el-side-empty", "Pick a part, then click a tile to place it."));
    });
    if (selected !== this.shown) this.rows.querySelector<HTMLElement>('[aria-pressed="true"]')?.scrollIntoView({ block: "nearest" });
    this.shown = selected;
  }
}
