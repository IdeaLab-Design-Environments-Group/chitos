import { el } from "../ui/dom.js";

export interface Layer<K extends string> {
  key: K;
  text: string;
  /** Offered only once there is a route */
  routed: boolean;
  on: boolean;
}

/** A labelled checkbox per layer, which also remembers what is shown; the keys land in data-toggle */
export class LayerBar<K extends string> {
  readonly element = el("div", "net-toolbar");
  private readonly rows: { key: K; routed: boolean; item: HTMLElement; box: HTMLInputElement }[];

  constructor(layers: readonly Layer<K>[], onChange: () => void) {
    this.rows = layers.map(({ key, text, routed, on }) => {
      const item = el("label", "net-toggle");
      const box = el("input") as HTMLInputElement;
      box.type = "checkbox";
      box.setAttribute("data-toggle", key);
      box.checked = on;
      box.addEventListener("change", onChange);
      const name = el("span");
      name.textContent = text;
      item.append(box, name);
      return { key, routed, item, box };
    });
    this.element.append(...this.rows.map((row) => row.item));
    this.showRouted(false);
  }

  get shown(): Record<K, boolean> {
    return Object.fromEntries(this.rows.map(({ key, box }) => [key, box.checked])) as Record<K, boolean>;
  }

  set(layers: Partial<Record<K, boolean>>): void {
    for (const { key, box } of this.rows) box.checked = layers[key] ?? box.checked;
  }

  showRouted(there: boolean): void {
    for (const { routed, item } of this.rows) item.hidden = routed && !there;
  }
}

export function textButton(text: string, onClick: () => void): HTMLButtonElement {
  const button = el("button", "net-button") as HTMLButtonElement;
  button.type = "button";
  button.textContent = text;
  button.addEventListener("click", onClick);
  return button;
}

/** A slider from 0 to 100; its owner may change `max` */
export function slider(name: string, onInput: (value: number) => void): HTMLInputElement {
  const input = el("input", "net-slider") as HTMLInputElement;
  input.type = "range";
  input.min = "0";
  input.max = "100";
  input.step = "any";
  input.setAttribute("aria-label", name);
  input.addEventListener("input", () => onInput(Number(input.value)));
  return input;
}

export function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
