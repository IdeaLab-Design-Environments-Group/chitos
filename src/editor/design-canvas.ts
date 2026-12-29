import { padAtPoint, partAtPoint, placePart, slideTo } from "../design/design-placement.js";
import type { DesignState, Tool } from "../design/design-store.js";
import type { DesignPart } from "../schema/design.js";
import type { Check } from "../parts/fab-library.js";
import type { NetScene } from "../design/net-scene.js";
import { placeComponents } from "../design/placed-components.js";
import type { RoutedComponent, Vec2 } from "../schema/route-result.js";
import { describeSpot } from "./design-canvas-text.js";
import { CanvasCursor } from "./design-cursor.js";
import { el, whenChanged } from "../ui/dom.js";
import { NetFlatView } from "../viewer/net-flat-view.js";
import { circle, label, line, svgEl } from "../viewer/net-svg.js";

export interface CanvasHandlers {
  selectPart(id: string | null): void;
  setTool(tool: Tool | null): void;
  placePart(part: DesignPart): void;
  movePart(part: DesignPart): void;
  togglePad(part: string, pad: string, net: string): void;
}

/** Screen pixels: how far a press may wander and still click, and how close to a pad a click counts */
const DRAG_SLOP = 3;
const PAD_REACH = 6;
/** Highest pad name, mm */
const PAD_NAME_SIZE = 1.5;

interface Press {
  x: number;
  y: number;
  moved: boolean;
  part: DesignPart | null;
  /** From the part's middle to where it was grabbed */
  grab: Vec2;
}

const HELP = "Arrow keys move a cursor over the tiles, with Shift in bigger steps. Enter does what a click there does. "
  + "Enter on the selected part picks it up; Enter again puts it down. R turns it, Delete removes it, Escape stops.";

/** The flat net for editing: place, select and drag parts, and click pads onto a net */
export class DesignCanvas {
  private readonly flat = new NetFlatView();
  private readonly tip = el("p", { className: "canvas-tip", role: "status" });
  readonly element = el("div", "canvas", this.flat.element, this.tip, el("p", { id: "canvas-help", hidden: true }, HELP));
  private readonly marks: SVGGElement;
  private readonly ghost: SVGGElement;
  private readonly cursor: CanvasCursor;
  private state: DesignState | null = null;
  private scene: NetScene | null = null;
  private problems: ReadonlyMap<string, string> = new Map();
  private press: Press | null = null;
  private dragged: DesignPart | null = null;
  /** The preview as it was drawn, moved from there while only its place changes */
  private drawn: DesignPart | null = null;
  /** Where the pointer or the keyboard cursor is, null when neither is on the net */
  private at: Vec2 | null = null;

  constructor(private readonly on: CanvasHandlers) {
    const { svg, overlay } = this.flat;
    this.marks = svgEl("g", { "pointer-events": "none" }, overlay);
    this.ghost = svgEl("g", { "pointer-events": "none" }, overlay);
    this.cursor = new CanvasCursor(svgEl("g", { "pointer-events": "none" }, overlay));
    const attributes = { tabindex: "0", role: "application", "aria-label": "Flat net, parts and pads", "aria-describedby": "canvas-help" };
    for (const [name, value] of Object.entries(attributes)) svg.setAttribute(name, value);
    this.listen(svg);
  }

  focus(): void {
    this.flat.svg.focus({ preventScroll: true });
  }

  update(state: DesignState, scene: NetScene | null, problems: ReadonlyMap<string, string>, stale: boolean): void {
    this.state = state;
    this.scene = scene;
    this.problems = problems;
    this.element.classList.toggle("is-stale", stale);
    this.element.dataset.tool = state.tool?.kind ?? "none";
    this.showScene(scene);
    this.drawMarks(scene, state.part, state.joint, state.tool, problems);
    this.hover();
  }

  private readonly showScene = whenChanged((scene: NetScene | null) => {
    this.flat.setScene(scene);
    this.lift(this.drawn);
  });

  private listen(svg: SVGSVGElement): void {
    svg.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      this.cursor.hide();
      this.at = this.flat.clientToNet(e.clientX, e.clientY);
      const part = this.grabbable();
      const middle = part && this.componentOf(part.id)!.bodyCentre;
      this.press = {
        x: e.clientX, y: e.clientY, moved: false, part,
        grab: middle && this.at ? [this.at[0] - middle[0], this.at[1] - middle[1]] : [0, 0],
      };
      this.element.classList.add("is-pointed");
      this.focus();
      // ours to drag; the view pans with the others
      if (part) e.preventDefault();
    });
    svg.addEventListener("pointermove", (e) => {
      this.cursor.hide();
      this.at = this.flat.clientToNet(e.clientX, e.clientY);
      const { press } = this;
      if (press && !press.moved && Math.hypot(e.clientX - press.x, e.clientY - press.y) >= DRAG_SLOP) {
        press.moved = true;
        if (press.part) svg.setPointerCapture(e.pointerId);
      }
      if (press?.moved && press.part) this.drag(press, press.part);
      else if (!press) this.hover();
    });
    svg.addEventListener("pointerup", () => {
      const { press, dragged } = this;
      this.stopDrag();
      if (dragged) this.on.movePart(dragged);
      else if (press && !press.moved && this.at) this.tap(this.at);
    });
    svg.addEventListener("pointercancel", () => this.stopDrag());
    svg.addEventListener("pointerleave", () => {
      if (this.press || this.cursor.shown) return;
      this.at = null;
      this.hover();
    });
    svg.addEventListener("focus", () => {
      if (!this.press && svg.matches(":focus-visible")) this.showCursor();
    });
    svg.addEventListener("blur", () => {
      this.cursor.hide();
      this.at = null;
      this.hover();
    });
    svg.addEventListener("keydown", (e) => this.onKey(e));
    // the marks keep their size on screen
    this.flat.element.addEventListener("wheel", () => this.cursor.draw(this.flat.mmPerPixel()));
  }

  private onKey(e: KeyboardEvent): void {
    if (e.metaKey || e.ctrlKey || e.altKey || !this.scene) return;
    if (this.cursor.move(e.key, e.shiftKey, this.flat.mmPerPixel())) {
      e.preventDefault();
      this.showCursor();
      return;
    }
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    const under = this.cursor.shown && this.at ? this.partUnder(this.at) : null;
    if (!this.cursor.shown) this.showCursor();
    else if (under && !this.state!.tool && under.id === this.state!.part) this.on.setTool({ kind: "move", part: under.id, rot: under.rot });
    else this.tap(this.at!);
  }

  private showCursor(): void {
    if (!this.scene) return;
    this.element.classList.remove("is-pointed");
    this.at = this.cursor.show(this.scene.faces, this.flat.mmPerPixel());
    this.hover();
  }

  /** Forgets a drag in progress; true if there was one */
  stopDrag(): boolean {
    const dragging = this.dragged !== null;
    this.press = null;
    this.dragged = null;
    this.hover();
    return dragging;
  }

  private tap(at: Vec2): void {
    const { tool } = this.state!;
    if (tool?.kind === "place" || tool?.kind === "move") {
      const { part, check } = this.fitAt(tool, at)!;
      if (!check.ok) return;
      if (tool.kind === "place") this.on.placePart(part);
      else {
        this.on.setTool(null);
        this.on.movePart(part);
      }
      return;
    }
    const pad = tool && this.padUnder(at);
    if (tool && pad) this.on.togglePad(pad.part, pad.pad, tool.net);
    else this.on.selectPart(this.partUnder(at)?.id ?? null);
  }

  private grabbable(): DesignPart | null {
    const tool = this.state?.tool;
    return this.at && tool?.kind !== "place" && tool?.kind !== "move" ? this.partUnder(this.at) : null;
  }

  private drag({ grab }: Press, part: DesignPart): void {
    const { current } = this.state!;
    if (!current || !this.at) return;
    const { design, tiles: { faces } } = current;
    const target: Vec2 = [this.at[0] - grab[0], this.at[1] - grab[1]];
    this.dragged = slideTo(design, faces, this.dragged ?? part, target);
    const { check } = placePart(design, faces, this.dragged, target);
    this.drawGhost(this.dragged, true);
    this.say(check.ok ? `${part.id} on tile ${this.dragged.tile + 1}` : `${part.id} stays here: ${check.reason}`, !check.ok);
  }

  /** Preview and words for what a click here would do */
  private hover(): void {
    if (this.dragged) return;
    const { state, at } = this;
    const tool = state?.tool ?? null;
    const placing = tool?.kind === "place" || tool?.kind === "move" ? tool : null;
    const fit = at && placing ? this.fitAt(placing, at) : null;
    this.drawGhost(fit?.part ?? null, fit?.check.ok ?? true);
    const spot = {
      tool,
      fit: fit?.check ?? null,
      pad: at && tool?.kind === "wire" ? this.padUnder(at) : null,
      part: at && this.cursor.shown ? (this.partUnder(at)?.id ?? null) : null,
      selected: state?.part ?? null,
      keyboard: this.cursor.shown,
    };
    this.say(this.scene && (this.scene.components.length > 0 || tool) ? describeSpot(spot) : "", fit !== null && !fit.check.ok);
  }

  /** Only what changed is written: anything else would lay the page out again at every move */
  private readonly say = whenChanged((words: string, bad: boolean) => {
    this.tip.textContent = words;
    this.tip.classList.toggle("is-bad", bad);
  });

  private fitAt(tool: Exclude<Tool, { kind: "wire" }>, at: Vec2): { part: DesignPart; check: Check } | null {
    const { current } = this.state!;
    if (!current) return null;
    const { design, tiles: { faces } } = current;
    const base = tool.kind === "place"
      ? { id: "", footprint: tool.footprint, tile: faces[0]!.id, pos: at }
      : design.parts.find((p) => p.id === tool.part);
    return base ? placePart(design, faces, { ...base, rot: tool.rot }, at) : null;
  }

  private padUnder(at: Vec2): ReturnType<typeof padAtPoint> {
    return padAtPoint(this.scene?.components ?? [], at, PAD_REACH * this.flat.mmPerPixel());
  }

  private partUnder(at: Vec2): DesignPart | null {
    const id = partAtPoint(this.scene?.components ?? [], at, DRAG_SLOP * this.flat.mmPerPixel());
    return this.state?.current?.design.parts.find((p) => p.id === id) ?? null;
  }

  private componentOf(id: string): RoutedComponent | undefined {
    return this.scene?.components.find((c) => c.id === id);
  }

  private readonly drawMarks = whenChanged((
    scene: NetScene | null,
    selected: string | null,
    joint: number | null,
    tool: Tool | null,
    problems: ReadonlyMap<string, string>,
  ) => {
    this.marks.replaceChildren();
    if (scene && joint !== null) this.markJoint(scene, joint);
    for (const part of scene?.components ?? []) {
      if (problems.has(part.id)) box(part, part.bodyCentre, part.body, "canvas-problem", this.marks);
      if (part.id === selected) {
        box(part, part.bodyCentre, part.body, "canvas-selected", this.marks);
        for (const pad of part.pads) label(pad.name, pad.pos, Math.min(PAD_NAME_SIZE, 0.8 * Math.min(...pad.size)), this.marks);
      }
      if (tool?.kind !== "wire") continue;
      for (const pad of part.pads) {
        if (pad.net === tool.net) box(part, pad.pos, pad.size, "canvas-on-net", this.marks);
      }
    }
  });

  /** Both sides, which lie apart at a seam */
  private markJoint({ faces, joints }: NetScene, index: number): void {
    const { faceA, sideA, faceB, sideB } = joints[index]!;
    for (const [face, side] of [[faceA, sideA], [faceB, sideB]] as const) {
      const { flat } = faces.find((f) => f.id === face)!;
      line(flat[side]!, flat[(side + 1) % flat.length]!, { class: "canvas-joint" }, this.marks);
    }
  }

  private drawGhost(part: DesignPart | null, ok: boolean): void {
    if (!part && !this.drawn) return;
    this.ghost.setAttribute("class", ok ? "canvas-ghost" : "canvas-ghost is-bad");
    const { drawn } = this;
    if (part && drawn && part.id === drawn.id && part.footprint === drawn.footprint && part.rot === drawn.rot) {
      this.ghost.setAttribute("transform", `translate(${part.pos[0] - drawn.pos[0]} ${part.pos[1] - drawn.pos[1]})`);
      return;
    }
    this.drawn = part;
    this.ghost.replaceChildren();
    this.ghost.removeAttribute("transform");
    this.lift(part);
    const design = this.state?.current?.design;
    if (!part || !design) return;
    const [component] = placeComponents({ ...design, parts: [part] });
    if (!component) return;
    box(component, component.bodyCentre, component.body, "canvas-ghost-body", this.ghost);
    if (component.cell) circle(component.cell.pos, component.cell.radius, { class: "canvas-ghost-body" }, this.ghost);
    for (const pad of component.pads) box(component, pad.pos, pad.size, "canvas-ghost-pad", this.ghost);
  }

  /** Fades the part that is moved, where it still lies */
  private lift(part: DesignPart | null): void {
    this.element.classList.toggle("is-moving", part !== null && part.id !== "");
    for (const g of this.flat.svg.querySelectorAll("[data-part]")) g.classList.toggle("is-lifted", g.getAttribute("data-part") === part?.id);
  }
}

/** A rectangle about `centre`, turned as the part is */
function box({ axis }: RoutedComponent, centre: Vec2, [w, h]: Vec2, className: string, parent: Element): void {
  const turn = (Math.atan2(axis[1], axis[0]) * 180) / Math.PI;
  svgEl("rect", { x: -w / 2, y: -h / 2, width: w, height: h, transform: `translate(${centre[0]} ${centre[1]}) rotate(${turn})`, class: className }, parent);
}
