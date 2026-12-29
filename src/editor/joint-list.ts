import { pinChoices, pinsOf } from "../design/design-checks.js";
import type { TiledDesign } from "../design/design-store.js";
import type { Joint } from "../schema/route-result.js";
import { button, capitalised, el, keepFocus } from "../ui/dom.js";
import { choice } from "./side-parts.js";

export interface JointHandlers {
  selectJoint(joint: number | null): void;
  /** Null leaves them to the router */
  setPins(joint: number, pins: number | null): void;
}

const COLUMNS = [
  ["Joint", ""], ["Length", ""], ["Fits", "Largest connector that fits"], ["Pins", "Auto takes the fewest that carry every net the tiles share"],
] as const;

/** The joints between tiles: how long, what connector fits, and how many pins to use */
export class JointList {
  private readonly rows = el("tbody");
  readonly element = el("div", "joints", el("table", "joints-table",
    el("thead", "", el("tr", "", ...COLUMNS.map(([name, title]) => el("th", { scope: "col", title }, name)))), this.rows));

  constructor(private readonly on: JointHandlers) {}

  update({ design, tiles: { joints } }: TiledDesign, selected: number | null): void {
    keepFocus(this.element, () => this.rows.replaceChildren(...joints.map((joint, i) => this.row(joint, i, pinsOf(design, i), i === selected))));
  }

  private row(joint: Joint, index: number, pins: number | null, selected: boolean): HTMLElement {
    const name = button("joints-name", capitalised(joint.name), () => {});
    name.dataset.key = `joint ${index}`;
    name.setAttribute("aria-pressed", String(selected));
    name.title = "Show it on the flat net";
    const choices = pinChoices(joint);
    const fits = choices.length > 0
      ? el("td", "", `${choices.at(-1)} pins`)
      : el("td", { title: "No connector fits this joint the way the net folds" }, "None");
    const row = el("tr", selected ? "is-selected" : "",
      el("td", "", name), el("td", "", `${joint.length.toFixed(0)} mm`), fits, el("td", "", choices.length > 0 ? this.pins(joint, index, choices, pins) : el("span", "", "–")));
    // the whole row is the target; the button gives it a place for the keyboard
    row.addEventListener("click", () => this.on.selectJoint(selected ? null : index));
    return row;
  }

  private pins({ name }: Joint, index: number, choices: readonly number[], pins: number | null): HTMLElement {
    const options = [["", "Auto"], ...choices.map((n) => [String(n), String(n)])] as [string, string][];
    const select = choice(`pins ${index}`, options, String(pins ?? ""), (value) => this.on.setPins(index, value === "" ? null : Number(value)));
    select.setAttribute("aria-label", `Pins at ${name}`);
    select.addEventListener("click", (e) => e.stopPropagation());
    return select;
  }
}
