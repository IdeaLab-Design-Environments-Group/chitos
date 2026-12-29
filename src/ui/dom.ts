type Tags = HTMLElementTagNameMap;
type Props<K extends keyof Tags> = Partial<Omit<Tags[K], "role" | "style">> & { role?: string; style?: string } & Record<`${string}-${string}`, string>;

/**
 * An element with its class, or its properties, and what is in it.
 * `role`, `style` and names with a dash are set as attributes.
 */
export function el<K extends keyof Tags>(tag: K, props: string | Props<K> = "", ...children: (Node | string)[]): Tags[K] {
  const node = document.createElement(tag);
  if (typeof props === "string") {
    if (props) node.className = props;
  } else {
    for (const [name, value] of Object.entries(props)) {
      if (name.includes("-") || name === "role" || name === "style") node.setAttribute(name, value as string);
      else (node as unknown as Record<string, unknown>)[name] = value;
    }
  }
  node.append(...children);
  return node;
}

export function button(className: string, label: string, onClick: () => void): HTMLButtonElement {
  const node = el("button", className, label);
  node.type = "button";
  node.addEventListener("click", onClick);
  return node;
}

/** Line drawings in a 16 by 16 box */
const ICONS = {
  undo: "M6 3 3 6l3 3M3 6h6.5a3.5 3.5 0 0 1 0 7H6",
  redo: "M10 3l3 3-3 3M13 6H6.5a3.5 3.5 0 0 0 0 7H10",
  turnLeft: "M3 3v3.500h3.500M3.300 6.500A5.200 5.200 0 1 1 3 9.500",
  turnRight: "M13 3v3.500H9.500M12.700 6.500A5.200 5.200 0 1 0 13 9.500",
  add: "M8 3v10M3 8h10",
  remove: "M4 4l8 8M12 4l-8 8",
};

/** A button showing only a drawing, named for screen readers and on hover */
export function iconButton(className: string, icon: keyof typeof ICONS, name: string, onClick: () => void): HTMLButtonElement {
  const node = button(className, "", onClick);
  node.innerHTML = `<svg viewBox="0 0 16 16" class="de-icon" aria-hidden="true"><path d="${ICONS[icon]}"/></svg>`;
  node.title = name;
  node.setAttribute("aria-label", name);
  return node;
}

/** Wraps `draw` so that it runs only when one of its arguments is another than last time */
export function whenChanged<A extends unknown[]>(draw: (...args: A) => void): (...args: A) => void {
  let last: A | null = null;
  return (...args) => {
    if (last && args.every((arg, i) => Object.is(arg, last![i]))) return;
    last = args;
    draw(...args);
  };
}

/** Rebuilds part of the page and gives focus back to the control with the same data-key */
export function keepFocus(root: HTMLElement, rebuild: () => void): void {
  const active = document.activeElement as HTMLElement | null;
  const key = root.contains(active) ? active?.dataset.key : undefined;
  rebuild();
  if (key === undefined) return;
  Array.from(root.querySelectorAll<HTMLElement>("[data-key]")).find((node) => node.dataset.key === key)?.focus({ preventScroll: true });
}

export function capitalised(words: string): string {
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Saves a file to the downloads folder */
export function downloadBlob(filename: string, blob: Blob): void {
  const link = el("a", { href: URL.createObjectURL(blob), download: filename });
  link.click();
  URL.revokeObjectURL(link.href);
}
