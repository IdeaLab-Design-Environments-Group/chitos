import { vi } from "vitest";
import { quickFill } from "../../src/design/design-fill.js";
import { newDesign } from "../../src/design/design-commands.js";
import { type DesignState, DesignStore, type TiledDesign } from "../../src/design/design-store.js";
import type { RouteResult, TileSet } from "../../src/schema/route-result.js";
import { readFileSync } from "node:fs";
import type { MockElement } from "./mock-dom.js";
import { descendants } from "./net-dom.js";

const fixture = <T>(name: string): T => JSON.parse(readFileSync(new URL(`./${name}.json`, import.meta.url), "utf8")) as T;
export const tiles = fixture<TileSet>("tetra-tiles");
export const result = fixture<RouteResult>("tetra-result");

export const emptyDesign: TiledDesign = { design: newDesign("Tetra", tiles.faces.map(({ flat, folded }) => ({ flat, folded }))), tiles };
export const filledDesign: TiledDesign = { design: quickFill(emptyDesign.design, tiles.faces).design, tiles };

export function stateWith(partial: Partial<DesignState> = {}): DesignState {
  return { ...new DesignStore().getState(), current: filledDesign, ...partial };
}

/** Everything written inside an element */
export function textOf(root: unknown): string {
  return descendants(root).filter((n) => !n.hidden).map((n) => n.textContent).filter(Boolean).join(" ");
}

export function find(root: unknown, selector: string): MockElement {
  const [found] = all(root, selector);
  if (!found) throw new Error(`no ${selector}`);
  return found;
}

export const all = (root: unknown, selector: string): MockElement[] => descendants(root).filter((n) => n.matches(selector));

/** An object whose methods are all spies */
export function spies<T extends object>(...names: (keyof T & string)[]): { [K in keyof T]: ReturnType<typeof vi.fn> } {
  return Object.fromEntries(names.map((name) => [name, vi.fn()])) as any;
}

export const event = (rest: Record<string, unknown> = {}): any => ({ preventDefault: vi.fn(), stopPropagation: vi.fn(), ...rest });
