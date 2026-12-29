import { el } from "../ui/dom.js";

export interface Toggle {
  item: HTMLElement;
  box: HTMLInputElement;
}

/** A labelled checkbox; `key` lands in data-toggle */
export function toggle(key: string, text: string, onChange: (on: boolean) => void): Toggle {
  const item = el("label", "net-toggle");
  const box = el("input") as HTMLInputElement;
  box.type = "checkbox";
  box.setAttribute("data-toggle", key);
  box.addEventListener("change", () => onChange(box.checked));
  const name = el("span");
  name.textContent = text;
  item.append(box, name);
  return { item, box };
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
