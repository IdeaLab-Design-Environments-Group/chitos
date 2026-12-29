import { el } from "../ui/dom.js";

/** Title line of a block in one of the side columns, with what stands beside the title */
export const sideHead = (title: string, ...beside: HTMLElement[]): HTMLElement => el("div", "el-side-head", el("h3", "el-side-title", title), ...beside);

/** A select showing `value`, from pairs of value and text. `key` finds it again when it is drawn anew. */
export function choice(key: string, options: readonly (readonly [string, string])[], value: string, onPick: (value: string) => void): HTMLSelectElement {
  const select = el("select", { className: "de-select", "data-key": key }, ...options.map(([one, text]) => el("option", { value: one }, text)));
  select.value = value;
  select.addEventListener("change", () => onPick(select.value));
  return select;
}
