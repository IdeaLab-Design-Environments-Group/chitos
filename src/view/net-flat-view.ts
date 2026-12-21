import { cableSizes } from "../model/cable-geometry.js";
import type { NetScene } from "../model/net-scene.js";
import type { Housing, PogoConnector, RoutedComponent, RouteResult, Tile, Vec2 } from "../model/route-result.js";
import { el } from "./dom.js";
import {
  BODY_COLOR, bodyOutline, CELL_COLOR, CLOTH_COLOR, courtyard, FEMALE_COLOR, GOLD_COLOR, HINGE_COLOR, HOLE_COLOR, HOUSING_COLOR,
  insetPolygon, jointName, MAGNET_COLOR, netColor, OPEN_COLOR, PAD_COLOR, padOutline, SEAM_COLOR, sideGaps, stadium, TILE_COLOR,
} from "./net-shapes.js";
import { circle, label, line, points, svgEl } from "./net-svg.js";

export interface FlatLayers {
  cables: boolean;
  holes: boolean;
  connectors: boolean;
  /** Connector places the router did not use */
  spares: boolean;
  parts: boolean;
  names: boolean;
}

const LAYERS: readonly { key: keyof FlatLayers; text: string; routed: boolean }[] = [
  { key: "cables", text: "Cables", routed: true },
  { key: "holes", text: "Holes", routed: true },
  { key: "connectors", text: "Connectors", routed: true },
  { key: "spares", text: "Unused connectors", routed: true },
  { key: "parts", text: "Parts", routed: false },
  { key: "names", text: "Names", routed: false },
];

const MARGIN = 0.05;
const WHEEL_ZOOM = 0.0015;
const MIN_SPAN = 8;
const MAX_ZOOM_OUT = 3;
/** Screen pixels a press may wander and still be a click */
const DRAG_SLOP = 3;

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

function bounds(pts: readonly Vec2[]): Box {
  const [xs, ys] = [pts.map((p) => p[0]), pts.map((p) => p[1])];
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const pad = MARGIN * Math.max(x1 - x0, y1 - y0);
  // svg y points down
  return { x: x0 - pad, y: -y1 - pad, w: x1 - x0 + 2 * pad, h: y1 - y0 + 2 * pad };
}

/**
 * The flat net, seen from the top side. Drag pans, the wheel zooms.
 *
 * For an editor on top of it: tiles carry `data-tile`, parts `data-part` and pads `data-pad` (inside their part).
 * Listen on `svg`. A pointerdown you call preventDefault() on is yours; the view pans with the others.
 */
export class NetFlatView {
  readonly element = el("div", "net-flat");
  readonly svg: SVGSVGElement;
  /** Drawn above everything in net coordinates (mm, y up). Yours to fill; it survives setScene(). */
  readonly overlay: SVGGElement;
  private readonly drawing: SVGGElement;
  private readonly bar = el("div", "net-toolbar");
  private readonly toggles: { key: keyof FlatLayers; routed: boolean; item: HTMLElement; box: HTMLInputElement }[] = [];
  private layers: FlatLayers = { cables: true, holes: true, connectors: true, spares: false, parts: true, names: true };
  private groups: { key: keyof FlatLayers; node: SVGGElement }[] = [];
  private scene: NetScene | null = null;
  private home: Box = { x: 0, y: 0, w: 100, h: 100 };
  private view: Box = this.home;
  private drag: { x: number; y: number; view: Box; moving: boolean } | null = null;

  constructor({ toolbar = true } = {}) {
    this.svg = svgEl("svg", { preserveAspectRatio: "xMidYMid meet", role: "img", "aria-label": "Flat net" });
    const flipped = svgEl("g", { transform: "scale(1 -1)" }, this.svg);
    this.drawing = svgEl("g", {}, flipped);
    this.overlay = svgEl("g", {}, flipped);
    this.element.append(this.svg);
    if (toolbar) this.buildToolbar();
    this.listen();
    this.show(this.home);
  }

  setScene(scene: NetScene | null): void {
    this.scene = scene;
    this.drawing.replaceChildren();
    this.groups = [];
    for (const { routed, item } of this.toggles) item.hidden = routed && !scene?.result;
    if (!scene) return;
    this.drawTiles(scene);
    this.drawConnectors(scene);
    this.drawCables(scene);
    this.drawHoles(scene.result);
    this.drawContacts(scene);
    this.drawParts(scene);
    this.applyLayers();
    const home = bounds(scene.faces.flatMap((f) => f.flat));
    if (JSON.stringify(home) !== JSON.stringify(this.home)) {
      this.home = home;
      this.show(home);
    }
  }

  setLayers(layers: Partial<FlatLayers>): void {
    this.layers = { ...this.layers, ...layers };
    this.applyLayers();
  }

  /** Show the whole net, or just these points of it */
  fit(around?: readonly Vec2[]): void {
    this.show(around ? bounds(around) : this.home);
  }

  /** A pointer event's position on the net, or null while the view is not on screen */
  clientToNet(clientX: number, clientY: number): Vec2 | null {
    const p = this.toSvg(clientX, clientY);
    return p && [p.x, -p.y];
  }

  /** Net mm per screen pixel, for handles that keep their size on screen */
  mmPerPixel(): number {
    return this.svg.getScreenCTM()?.inverse().a ?? 1;
  }

  private toSvg(clientX: number, clientY: number): { x: number; y: number } | null {
    const toUser = this.svg.getScreenCTM()?.inverse();
    if (!toUser) return null;
    const p = this.svg.createSVGPoint();
    p.x = clientX;
    p.y = clientY;
    return p.matrixTransform(toUser);
  }

  private show(view: Box): void {
    this.view = view;
    this.svg.setAttribute("viewBox", `${view.x} ${view.y} ${view.w} ${view.h}`);
  }

  private buildToolbar(): void {
    for (const { key, text, routed } of LAYERS) {
      const item = el("label", "net-toggle");
      const box = el("input") as HTMLInputElement;
      box.type = "checkbox";
      box.setAttribute("data-toggle", key);
      box.addEventListener("change", () => this.setLayers({ [key]: box.checked }));
      const name = el("span");
      name.textContent = text;
      item.append(box, name);
      item.hidden = routed;
      this.toggles.push({ key, routed, item, box });
      this.bar.append(item);
    }
    const fit = el("button", "net-button") as HTMLButtonElement;
    fit.type = "button";
    fit.textContent = "Fit";
    fit.addEventListener("click", () => this.fit());
    this.bar.append(fit);
    this.bar.addEventListener("pointerdown", (e) => e.stopPropagation());
    this.element.append(this.bar);
    this.applyLayers();
  }

  private applyLayers(): void {
    for (const { key, node } of this.groups) node.setAttribute("display", this.layers[key] ? "inline" : "none");
    for (const { key, box } of this.toggles) box.checked = this.layers[key];
  }

  private listen(): void {
    this.element.addEventListener("pointerdown", (e) => {
      if (e.defaultPrevented || e.button !== 0) return;
      this.drag = { x: e.clientX, y: e.clientY, view: this.view, moving: false };
    });
    this.element.addEventListener("pointermove", (e) => {
      const drag = this.drag;
      if (!drag) return;
      const [dx, dy] = [e.clientX - drag.x, e.clientY - drag.y];
      if (!drag.moving) {
        if (Math.hypot(dx, dy) < DRAG_SLOP) return;
        drag.moving = true;
        // only now, so that a plain click still reaches what is under it
        this.element.setPointerCapture(e.pointerId);
      }
      const scale = this.mmPerPixel();
      this.show({ ...drag.view, x: drag.view.x - dx * scale, y: drag.view.y - dy * scale });
    });
    for (const end of ["pointerup", "pointercancel"] as const) this.element.addEventListener(end, () => (this.drag = null));
    this.element.addEventListener("wheel", (e) => {
      e.preventDefault();
      const at = this.toSvg(e.clientX, e.clientY);
      if (!at) return;
      const { x, y, w, h } = this.view;
      const largest = Math.max(this.home.w, this.home.h) * MAX_ZOOM_OUT;
      const factor = Math.min(largest / Math.max(w, h), Math.max(MIN_SPAN / Math.max(w, h), Math.exp(e.deltaY * WHEEL_ZOOM)));
      this.show({ x: at.x - (at.x - x) * factor, y: at.y - (at.y - y) * factor, w: w * factor, h: h * factor });
    }, { passive: false });
  }

  /** A layer's group; everything but tiles and parts lets the pointer through */
  private group(name: string, key: keyof FlatLayers, solid = false): SVGGElement {
    const node = svgEl("g", solid ? { "data-layer": name } : { "data-layer": name, "pointer-events": "none" }, this.drawing);
    this.groups.push({ key, node });
    return node;
  }

  private drawTiles({ faces, joints }: NetScene): void {
    const layer = svgEl("g", { "data-layer": "tiles" }, this.drawing);
    for (const tile of faces) {
      const g = svgEl("g", { "data-tile": tile.id }, layer);
      svgEl("polygon", { points: points(tile.flat), fill: CLOTH_COLOR }, g);
      svgEl("polygon", { points: points(insetPolygon(tile.flat, sideGaps(tile, joints))), fill: TILE_COLOR }, g);
      this.drawSides(g, tile);
    }
  }

  private drawSides(g: Element, { flat, sides }: Tile): void {
    const looks = {
      hinge: { stroke: HINGE_COLOR, "stroke-width": 0.8 },
      seam: { stroke: SEAM_COLOR, "stroke-width": 0.5, "stroke-dasharray": "2 1.2" },
      boundary: { stroke: OPEN_COLOR, "stroke-width": 0.4 },
    };
    sides.forEach((side, k) => line(flat[k]!, flat[(k + 1) % flat.length]!, looks[side.kind], g));
  }

  private drawCables({ result, colors }: NetScene): void {
    const layer = this.group("cables", "cables");
    if (!result) return;
    const width = 2 * cableSizes(result.params).wireRadius;
    const drawSide = (bottom: boolean): void => {
      for (const net of result.nets) for (const s of net.segments) {
        if ((s.kind !== "run" && s.kind !== "pad") || (s.side === "bottom") !== bottom) continue;
        const look: Record<string, string> = bottom ? { "stroke-dasharray": "2 1.2" } : { "stroke-linecap": "round" };
        line(s.a.pos, s.b.pos, { stroke: netColor(colors, net.name), "stroke-width": bottom ? width * 0.7 : width, ...look }, layer);
      }
    };
    drawSide(true);
    drawSide(false);
  }

  private drawHoles(result: RouteResult | null): void {
    const layer = this.group("holes", "holes");
    if (!result) return;
    const { holeRadius } = cableSizes(result.params);
    for (const hole of result.holes) {
      if (hole.through) circle(hole.pos, holeRadius, { fill: HOLE_COLOR, stroke: "#fff", "stroke-width": 0.25 }, layer);
    }
  }

  private drawConnectors({ result, joints, faces }: NetScene): void {
    const used = this.group("connectors", "connectors");
    const spare = this.group("spares", "spares");
    for (const c of result?.pogoConnectors ?? []) {
      const g = svgEl("g", { "data-connector": c.id, opacity: c.used ? 1 : 0.45 }, c.used ? used : spare);
      this.drawHousing(g, c, c.male, [c.length, c.width], HOUSING_COLOR);
      this.drawHousing(g, c, c.female, [c.femaleLength, c.femaleWidth], FEMALE_COLOR);
      if (!c.used) continue;
      const joint = joints[c.joint]!;
      for (const housing of [c.male, c.female]) {
        const side = housing.face === joint.faceA ? joint.sideA : joint.sideB;
        const { flat } = faces[housing.face]!;
        const [a, b] = [flat[side]!, flat[(side + 1) % flat.length]!];
        const across: Vec2 = [-housing.dir[1], housing.dir[0]];
        const outward = Math.sign(((a[0] + b[0]) / 2 - housing.pos[0]) * across[0] + ((a[1] + b[1]) / 2 - housing.pos[1]) * across[1]);
        const off = outward * c.femaleWidth * 0.33;
        label(jointName(joints, c.joint), [housing.pos[0] + across[0] * off, housing.pos[1] + across[1] * off], 1.7, g, housing.dir);
      }
    }
  }

  private drawHousing(g: Element, c: PogoConnector, h: Housing, [length, width]: Vec2, color: string): void {
    const outline = points(stadium(h.pos, h.dir, length, width));
    svgEl("polygon", { points: outline, fill: color, "fill-opacity": 0.16, stroke: color, "stroke-width": 0.35 }, g);
    for (const end of [-1, 1]) {
      const at: Vec2 = [h.pos[0] + h.dir[0] * c.magnetOffset * end, h.pos[1] + h.dir[1] * c.magnetOffset * end];
      circle(at, c.magnetDiameter / 2, { fill: MAGNET_COLOR, stroke: color, "stroke-width": 0.15 }, g);
    }
  }

  /** Solder tails, above the cables that end on them */
  private drawContacts({ result, colors }: NetScene): void {
    const layer = this.group("contacts", "connectors");
    if (!result) return;
    for (const c of result.pogoConnectors) {
      if (!c.used) continue;
      c.pairs.forEach((id, k) => {
        const pair = result.pogoPairs[id]!;
        const look = { fill: GOLD_COLOR, stroke: netColor(colors, c.pinNets[k] ?? null), "stroke-width": 0.35 };
        circle(pair.pin.pos, 0.7, look, layer);
        circle(pair.pad.pos, 0.7, look, layer);
      });
    }
  }

  private drawParts({ components, colors }: NetScene): void {
    const layer = this.group("parts", "parts", true);
    const names = this.group("names", "names");
    for (const part of components) {
      this.drawPart(svgEl("g", { "data-part": part.id }, layer), part, colors);
      const top = Math.max(...courtyard(part).map((p) => p[1]), part.cell ? part.cell.pos[1] + part.cell.radius : -Infinity);
      label(part.id, [part.pos[0], top + 1.5], 2.4, names);
    }
  }

  private drawPart(g: Element, part: RoutedComponent, colors: NetScene["colors"]): void {
    svgEl("title", {}, g).textContent = `${part.id}, ${part.footprint}`;
    svgEl("polygon", { points: points(courtyard(part)), fill: "transparent" }, g);
    const drawPads = (below: boolean): void => {
      for (const pad of part.pads) {
        if ((pad.side === "bottom") !== below) continue;
        const look = { "data-pad": pad.name, fill: PAD_COLOR, stroke: pad.net === null ? "none" : netColor(colors, pad.net), "stroke-width": 0.35 };
        if (pad.round) circle(pad.pos, pad.size[0] / 2, look, g);
        else svgEl("polygon", { points: points(padOutline(part, pad)), ...look }, g);
      }
    };
    drawPads(true);
    svgEl("polygon", { points: points(bodyOutline(part)), fill: BODY_COLOR, "fill-opacity": part.cell ? 0.5 : 0.9 }, g);
    if (part.cell) circle(part.cell.pos, part.cell.radius, { fill: CELL_COLOR, "fill-opacity": 0.85, stroke: SEAM_COLOR, "stroke-width": 0.3 }, g);
    drawPads(false);
  }
}
