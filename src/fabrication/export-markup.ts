import type { Vec2 } from "../schema/route-result.js";

export type Attributes = Readonly<Record<string, string | number>>;

/** A page in mm with y down, onto which the flat net is drawn seen from its top side */
export interface Page {
  width: number;
  height: number;
  at(p: Vec2): Vec2;
}

export function escapeMarkup(text: string): string {
  return text.replace(/[\u0000-\u001f]+/g, " ").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export const round = (v: number): number => Math.round(v * 1000) / 1000 || 0;

export function tag(name: string, attributes: Attributes, content = ""): string {
  const listed = Object.entries(attributes).map(([key, v]) => ` ${key}="${typeof v === "number" ? round(v) : escapeMarkup(v)}"`).join("");
  return content === "" ? `<${name}${listed}/>` : `<${name}${listed}>${content}</${name}>`;
}

export function pageAround(points: readonly Vec2[], margin: number, below = 0, atLeast = 0): Page {
  const span = (k: 0 | 1): [number, number] => [Math.min(...points.map((p) => p[k])), Math.max(...points.map((p) => p[k]))];
  const [[x0, x1], [y0, y1]] = [span(0), span(1)];
  return {
    width: round(Math.max(atLeast, x1 - x0 + 2 * margin)),
    height: round(y1 - y0 + 2 * margin + below),
    at: ([x, y]) => [x - x0 + margin, y1 - y + margin],
  };
}

export function polygon(page: Page, outline: readonly Vec2[], attributes: Attributes = {}): string {
  return tag("polygon", { ...attributes, points: outline.map((p) => page.at(p).map(round).join(",")).join(" ") });
}

export function circle(page: Page, at: Vec2, r: number, attributes: Attributes = {}): string {
  const [cx, cy] = page.at(at);
  return tag("circle", { ...attributes, cx, cy, r });
}

export function line(page: Page, a: Vec2, b: Vec2, attributes: Attributes = {}): string {
  const [[x1, y1], [x2, y2]] = [page.at(a), page.at(b)];
  return tag("line", { ...attributes, x1, y1, x2, y2 });
}

/** Text centred on a point, reading along `dir` but never upside down */
export function label(page: Page, text: string, at: Vec2, size: number, dir: Vec2 = [1, 0], attributes: Attributes = {}): string {
  const [x, y] = page.at(at);
  const upright = dir[0] < -1e-6 || (dir[0] < 1e-6 && dir[1] < 0) ? -1 : 1;
  const turn = round((-Math.atan2(dir[1] * upright, dir[0] * upright) * 180) / Math.PI);
  return tag("text", {
    ...attributes, "font-size": size, "text-anchor": "middle",
    // centred by hand: some cutting programs ignore dominant-baseline
    transform: `translate(${round(x)} ${round(y)}) rotate(${turn}) translate(0 ${round(size * 0.35)})`,
  }, escapeMarkup(text));
}
