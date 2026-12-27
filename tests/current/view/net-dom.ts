/** The mock DOM plus what the net views need of it: SVG elements, sizes, frames. */
import { readFileSync } from "node:fs";
import * as THREE from "three";
import type { PatternTile } from "../../../src/model/design.js";
import type { NetScene } from "../../../src/model/net-scene.js";
import type { RouteResult, Tile, TileSet, Vec3 } from "../../../src/model/route-result.js";
import { installDom, MockElement } from "./mock-dom.js";

export interface NetDom {
  /** Run the frames asked for so far, at this time in ms */
  frame(now: number): void;
  pendingFrames(): number;
  /** Give every observed element a size, 0 for hidden */
  resize(width: number, height: number): void;
}

export function installNetDom(reducedMotion = true): NetDom {
  const { document, window } = installDom();
  (document as any).createElementNS = (_ns: string, tag: string) => document.createElement(tag);
  (window as any).devicePixelRatio = 1;
  (window as any).matchMedia = () => ({ matches: reducedMotion });
  Object.assign(MockElement.prototype, {
    replaceChildren(this: MockElement, ...nodes: MockElement[]) {
      this.children.length = 0;
      this.append(...nodes);
    },
    scrollIntoView() {},
  });
  let frames: ((now: number) => void)[] = [];
  let observers: { element: any; callback: () => void }[] = [];
  const g = globalThis as any;
  g.requestAnimationFrame = (f: (now: number) => void) => frames.push(f);
  g.cancelAnimationFrame = () => { frames = []; };
  g.ResizeObserver = class {
    constructor(private readonly callback: () => void) {}
    observe(element: any) { observers.push({ element, callback: this.callback }); }
    disconnect() { observers = observers.filter((o) => o.callback !== this.callback); }
  };
  return {
    frame(now) {
      const due = frames;
      frames = [];
      for (const f of due) f(now);
    },
    pendingFrames: () => frames.length,
    resize(width, height) {
      for (const { element, callback } of [...observers]) {
        element.clientWidth = width;
        element.clientHeight = height;
        callback();
      }
    },
  };
}

export function uninstallNetDom(): void {
  for (const key of ["document", "window", "requestAnimationFrame", "cancelAnimationFrame", "ResizeObserver"]) delete (globalThis as any)[key];
}

export function descendants(root: unknown): MockElement[] {
  const node = root as MockElement;
  return [node, ...node.children.flatMap(descendants)];
}

export function withAttribute(root: unknown, name: string, value?: string): MockElement[] {
  return descendants(root).filter((n) => (value === undefined ? n.getAttribute(name) !== null : n.getAttribute(name) === value));
}

export function button(root: unknown, text: string): MockElement {
  const found = descendants(root).find((n) => n.tagName === "button" && n.textContent === text);
  if (!found) throw new Error(`no button "${text}"`);
  return found;
}

/** Tetra or cube, as the app builds a scene from the router's result */
export function routedScene(name: "tetra" | "cube"): NetScene {
  const result = JSON.parse(readFileSync(new URL(`../fixtures/${name}-result.json`, import.meta.url), "utf8")) as RouteResult;
  const { faces, joints, components } = result;
  return { faces, joints, components, result, colors: { PWR: "#e8261f", GND: "#222222" } };
}

export function tilesScene(name: "tetra" | "cube"): NetScene {
  const { faces, joints } = JSON.parse(readFileSync(new URL(`../fixtures/${name}-tiles.json`, import.meta.url), "utf8")) as TileSet;
  return { faces, joints, components: [], result: null, colors: {} };
}

/** The pattern of some tiles, with their solid turned the way it should stand */
export const stood = (faces: readonly Tile[], turn: THREE.Quaternion): PatternTile[] =>
  faces.map(({ flat, folded }) => ({ flat, folded: folded.map((p) => new THREE.Vector3(...p).applyQuaternion(turn).toArray() as Vec3) }));
