import type { Vec2 } from "../schema/route-result.js";

const NS = "http://www.w3.org/2000/svg";

export function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K, attributes: Record<string, string | number> = {}, parent?: Element,
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(NS, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
  parent?.appendChild(node);
  return node;
}

export function points(polygon: readonly Vec2[]): string {
  return polygon.map(([x, y]) => `${x},${y}`).join(" ");
}

export function line(a: Vec2, b: Vec2, attributes: Record<string, string | number>, parent: Element): SVGLineElement {
  return svgEl("line", { x1: a[0], y1: a[1], x2: b[0], y2: b[1], ...attributes }, parent);
}

export function circle(at: Vec2, r: number, attributes: Record<string, string | number>, parent: Element): SVGCircleElement {
  return svgEl("circle", { cx: at[0], cy: at[1], r, ...attributes }, parent);
}

/** Upright text in a drawing whose y axis points up; `dir` is the direction it reads along */
export function label(text: string, at: Vec2, size: number, parent: Element, dir: Vec2 = [1, 0]): SVGTextElement {
  const [x, y] = dir[0] < -1e-9 || (Math.abs(dir[0]) <= 1e-9 && dir[1] < 0) ? [-dir[0], -dir[1]] : dir;
  const turn = (Math.atan2(y, x) * 180) / Math.PI;
  const node = svgEl("text", {
    transform: `translate(${at[0]} ${at[1]}) rotate(${turn}) scale(1 -1)`,
    "font-size": size, "text-anchor": "middle", "dominant-baseline": "central", class: "net-label",
    // a white rim keeps it readable over cables
    stroke: "#fff", "stroke-width": size * 0.22, "stroke-linejoin": "round", "paint-order": "stroke",
  }, parent);
  node.textContent = text;
  return node;
}
