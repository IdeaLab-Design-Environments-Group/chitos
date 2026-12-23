import { vi } from "vitest";
import { quickFill } from "../../../src/model/design-fill.js";
import { newDesign } from "../../../src/model/design-commands.js";
import { type DesignState, DesignStore, type TiledDesign } from "../../../src/model/design-store.js";
import type { PolyMesh } from "../../../src/model/design.js";
import type { RouteResult, TileSet } from "../../../src/model/route-result.js";
import { readFileSync } from "node:fs";
import { MockElement } from "./mock-dom.js";
import { descendants, installNetDom, type NetDom } from "./net-dom.js";

const fixture = <T>(name: string): T => JSON.parse(readFileSync(new URL(`../fixtures/${name}.json`, import.meta.url), "utf8")) as T;
export const tiles = fixture<TileSet>("tetra-tiles");
export const result = fixture<RouteResult>("tetra-result");
const mesh: PolyMesh = { vertices: [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]], faces: [[0, 2, 1], [0, 1, 3], [1, 2, 3], [0, 3, 2]] };

export const emptyDesign: TiledDesign = { design: newDesign("Tetra", mesh), tiles };
export const filledDesign: TiledDesign = { design: quickFill(emptyDesign.design, tiles.faces).design, tiles };

export function stateWith(partial: Partial<DesignState> = {}): DesignState {
  return { ...new DesignStore().getState(), current: filledDesign, ...partial };
}

/** `tag`, `.class` or `[attribute="value"]`, each with any number of `:not()`, and lists of these */
function matches(node: any, selector: string): boolean {
  if (selector.includes(",")) return selector.split(",").some((one) => matches(node, one.trim()));
  const [, base, nots] = /^(.*?)((?::not\(.*?\))*)$/.exec(selector)!;
  if ([...nots!.matchAll(/:not\((.*?)\)/g)].some(([, not]) => matches(node, not!))) return false;
  if (base === ":disabled" || base === "[disabled]") return node.disabled;
  if (base!.startsWith(".")) return `${node.className} ${node.getAttribute("class") ?? ""}`.split(/\s+/).includes(base!.slice(1));
  const attribute = /^\[([\w-]+)(?:="(.*)")?\]$/.exec(base!);
  if (!attribute) return node.tagName === base;
  const [, name, value] = attribute;
  const data = name!.startsWith("data-") ? node.dataset[name!.slice(5)] : undefined;
  const found = data ?? node.getAttribute(name!);
  return found !== null && found !== undefined && (value === undefined || found === value);
}

/** The net views' DOM plus focus, selectors and the few layout calls of the editor */
export function installDesignDom(): NetDom {
  const dom = installNetDom();
  const doc = document as any;
  doc.activeElement = doc.body;
  Object.assign(MockElement.prototype, {
    focus(this: MockElement) {
      const last = doc.activeElement as MockElement;
      if (last === this) return;
      doc.activeElement = this;
      last.dispatch("blur");
      this.dispatch("focus");
    },
    contains(this: MockElement, node: unknown) {
      return descendants(this).includes(node as MockElement);
    },
    matches(this: MockElement, selector: string) {
      return selector === ":focus-visible" ? true : matches(this, selector);
    },
    querySelectorAll(this: MockElement, selector: string) {
      return descendants(this).slice(1).filter((n) => matches(n, selector));
    },
    querySelector(this: MockElement, selector: string) {
      return descendants(this).slice(1).find((n) => matches(n, selector)) ?? null;
    },
    removeAttribute(this: MockElement, name: string) {
      delete this.attributes[name];
    },
    getClientRects: () => [{}],
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1000, height: 500 }),
    insertAdjacentElement(this: MockElement, _where: string, node: MockElement) {
      this.parent?.append(node);
    },
  });
  Object.defineProperty(MockElement.prototype, "style", {
    configurable: true,
    get(this: any) {
      return (this.styles ??= { setProperty(name: string, value: string) { this[name] = value; } });
    },
  });
  return dom;
}

/** Everything written inside an element */
export function textOf(root: unknown): string {
  return descendants(root).filter((n) => !n.hidden).map((n) => n.textContent).filter(Boolean).join(" ");
}

export function find(root: unknown, selector: string): MockElement {
  const found = descendants(root).find((n) => matches(n, selector));
  if (!found) throw new Error(`no ${selector}`);
  return found;
}

export const all = (root: unknown, selector: string): MockElement[] => descendants(root).filter((n) => matches(n, selector));

/** An object whose methods are all spies */
export function spies<T extends object>(...names: (keyof T & string)[]): { [K in keyof T]: ReturnType<typeof vi.fn> } {
  return Object.fromEntries(names.map((name) => [name, vi.fn()])) as any;
}

export const event = (rest: Record<string, unknown> = {}): any => ({ preventDefault: vi.fn(), stopPropagation: vi.fn(), ...rest });
