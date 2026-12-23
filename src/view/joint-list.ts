import { pinChoices, pinsOf } from "../model/design-checks.js";
import type { TiledDesign } from "../model/design-store.js";
import { jointName } from "../model/net-outlines.js";
import type { Joint } from "../model/route-result.js";
import { button, capitalised, keepFocus, lengthText, text } from "./design-dom.js";
import { el } from "./dom.js";

export interface JointHandlers {
  selectJoint(joint: number | null): void;
  /** Null leaves them to the router */
  setPins(joint: number, pins: number | null): void;
}

const HINTS: Readonly<Record<string, string>> = {
  Fits: "Largest connector that fits",
  Pins: "Auto takes the fewest that carry every net the tiles share",
};

/** The joints between tiles: how long, what connector fits, and how many pins to use */
export class JointList {
  readonly element = el("div", "joints");
  private readonly rows = el("tbody");

  constructor(private readonly on: JointHandlers) {
    const table = el("table", "joints-table");
    const head = el("thead");
    const titles = el("tr");
    for (const title of ["Joint", "Length", "Fits", "Pins"]) {
      const cell = text("th", "", title);
      cell.setAttribute("scope", "col");
      cell.title = HINTS[title] ?? "";
      titles.append(cell);
    }
    head.append(titles);
    table.append(head, this.rows);
    this.element.append(table);
  }

  update({ design, tiles: { joints } }: TiledDesign, selected: number | null): void {
    keepFocus(this.element, () => {
      this.rows.replaceChildren(...joints.map((joint, i) => this.row(joint, i, jointName(joints, i), pinsOf(design, i), i === selected)));
    });
  }

  private row(joint: Joint, index: number, name: string, pins: number | null, selected: boolean): HTMLElement {
    const row = el("tr", selected ? "is-selected" : "");
    const pick = button("joints-name", capitalised(name), () => {});
    pick.dataset.key = `joint ${index}`;
    pick.setAttribute("aria-pressed", String(selected));
    pick.title = "Show it on the flat net";
    // the whole row is the target; the button gives it a place for the keyboard
    row.addEventListener("click", () => this.on.selectJoint(selected ? null : index));
    const choices = pinChoices(joint);
    const cells = [pick, lengthText(joint.length), choices.length > 0 ? `${choices.at(-1)} pins` : "None", this.pins(index, name, choices, pins)];
    const [nameCell, length, fits, count] = cells.map((content) => {
      const cell = el("td");
      if (typeof content === "string") cell.textContent = content;
      else cell.append(content);
      return cell;
    }) as [HTMLElement, HTMLElement, HTMLElement, HTMLElement];
    if (choices.length === 0) fits.title = "No connector fits this joint the way the net folds";
    row.append(nameCell, length, fits, count);
    return row;
  }

  private pins(index: number, name: string, choices: readonly number[], pins: number | null): HTMLElement {
    if (choices.length === 0) return text("span", "", "–");
    const select = el("select", "de-select") as HTMLSelectElement;
    select.dataset.key = `pins ${index}`;
    select.setAttribute("aria-label", `Pins at ${name}`);
    for (const count of [null, ...choices]) {
      const option = text("option", "", String(count ?? "Auto")) as HTMLOptionElement;
      option.value = String(count ?? "");
      select.append(option);
    }
    select.value = String(pins ?? "");
    select.addEventListener("click", (e) => e.stopPropagation());
    select.addEventListener("change", () => this.on.setPins(index, select.value === "" ? null : Number(select.value)));
    return select;
  }
}
