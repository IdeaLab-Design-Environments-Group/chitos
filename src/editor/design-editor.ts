import { partProblems } from "../design/design-checks.js";
import { type DesignState, shownRoute, type TiledDesign, type Tool } from "../design/design-store.js";
import type { PatternTile } from "../schema/design.js";
import type { NetScene } from "../design/net-scene.js";
import { type CanvasHandlers, DesignCanvas } from "./design-canvas.js";
import { HistoryButtons, type HistoryHandlers } from "./design-history.js";
import { type NetHandlers, NetPanel } from "./design-nets.js";
import { type FoldedLoader, FoldedPane } from "./design-folded.js";
import { circuitNote, RouteBar, type RouteHandlers } from "./design-route-bar.js";
import { splitPanes } from "./design-split.js";
import { button, el, whenChanged } from "../ui/dom.js";
import { Page } from "../ui/page.js";
import { type JointHandlers, JointList } from "./joint-list.js";
import { NetLegend, NetSummary } from "./net-summary.js";
import { PartList } from "./part-list.js";
import { PartMenu } from "./part-menu.js";
import { type PartHandlers, PartPanel } from "./part-panel.js";
import { sideHead } from "./side-parts.js";

export interface EditorHandlers extends CanvasHandlers, HistoryHandlers, RouteHandlers, PartHandlers, JointHandlers, NetHandlers {
  fill(): void;
  removeAllParts(): void;
  /** The page was left */
  closed(): void;
}

const QUARTER = 90;
const SMALL_TURN = 15;
/** The flat net's share beside the folded model, percent */
const NET_SHARE = 62;
const NO_PROBLEMS: ReadonlyMap<string, string> = new Map();

/** The Electronics page: the library on top, nets and parts on the left, the net flat and folded, routing and joints on the right */
export class DesignEditor {
  readonly page: Page;
  private readonly menu: PartMenu;
  private readonly history: HistoryButtons;
  private readonly clear: HTMLButtonElement;
  private readonly nets: NetPanel;
  private readonly parts: PartList;
  private readonly part: PartPanel;
  private readonly routeBar: RouteBar;
  private readonly canvas: DesignCanvas;
  private readonly folded: FoldedPane;
  private readonly joints: JointList;
  private readonly jointsSection: HTMLElement;
  private readonly summary = new NetSummary();
  private readonly legend = new NetLegend();
  private readonly summarySection: HTMLElement;
  private readonly stale = el("p", "route-stale", "From before your last change");
  private readonly status = el("p", { role: "status" });
  private readonly needDesign: readonly HTMLElement[];
  private state: DesignState | null = null;
  private scene: NetScene | null = null;

  constructor(private readonly on: EditorHandlers, loadFolded?: FoldedLoader) {
    this.page = new Page("electronics", "Electronics", (open) => (open ? this.draw() : on.closed()));
    this.menu = new PartMenu((footprint) => {
      on.setTool({ kind: "place", footprint, rot: 0 });
      this.canvas.focus();
    });
    this.history = new HistoryButtons(on);
    const fill = button("de-button", "Fill: LED at every corner + coin cell", () => on.fill());
    fill.title = "Replaces all parts";
    this.clear = button("de-button is-danger", "Remove all parts", () => on.removeAllParts());
    const toolbar = el("div", "de-toolbar", this.menu.element, fill, this.history.element, this.clear);

    this.nets = new NetPanel(on);
    this.parts = new PartList((id) => on.selectPart(id));
    this.part = new PartPanel(on);
    const left = el("aside", { className: "el-side", "aria-label": "Nets and parts" }, this.nets.element, this.part.element, this.parts.element);

    this.routeBar = new RouteBar(on);
    this.canvas = new DesignCanvas(on);
    this.folded = new FoldedPane(loadFolded);
    const middle = el("div", "de-middle", this.routeBar.element, splitPanes(this.canvas.element, this.folded.element, NET_SHARE));

    this.summarySection = el("section", "el-side-sect", sideHead("Routing"), this.stale, this.summary.element);
    this.joints = new JointList(on);
    this.jointsSection = el("section", "el-side-sect", sideHead("Joints"), this.joints.element);
    const right = el("aside", { className: "el-tools", "aria-label": "Routing and joints" }, this.summarySection, this.jointsSection);

    const workspace = el("div", "el-workspace", left, middle, right);
    this.page.body.append(toolbar, workspace, el("div", "el-footer-row", this.legend.element, this.status));
    this.needDesign = [toolbar, workspace];
    document.addEventListener("keydown", (e) => this.onKey(e));
  }

  /** Drawn only while the page is open, and when it opens */
  update(state: DesignState, scene: NetScene | null): void {
    this.state = state;
    this.scene = scene;
    this.page.note.textContent = circuitNote(state);
    this.routeBar.update(state);  // its clock must stop on a closed page too
    if (this.page.isOpen) this.draw();
  }

  private draw(): void {
    const { state, scene } = this;
    if (!state) return;
    const { current, part, joint, tool, busy, status } = state;
    const problems = current ? partProblems(current.design, current.tiles.faces) : NO_PROBLEMS;
    const stale = shownRoute(state)?.outOfDate ?? false;
    for (const node of this.needDesign) node.inert = !current;
    this.menu.update(tool?.kind === "place" ? tool.footprint : null);
    this.history.update(state);
    this.clear.disabled = !current || current.design.parts.length === 0;
    if (current) {
      this.showDesign(current, part, tool?.kind === "wire" ? tool.net : null, problems);
      this.showJoints(current, joint);
    }
    this.canvas.update(state, scene, problems, stale);
    this.showFolded(scene, current?.design.pattern ?? null);
    this.showResult(scene);
    this.stale.hidden = !stale;
    this.summarySection.classList.toggle("is-stale", stale);
    this.status.textContent = busy ? `${busy}…` : status.msg;
    this.status.className = `el-status status ${busy ? "is-busy" : status.kind}`;
  }

  private readonly showDesign = whenChanged(({ design }: TiledDesign, part: string | null, net: string | null, problems: ReadonlyMap<string, string>) => {
    this.nets.update(design, net);
    this.parts.update(design, part, problems);
    this.part.update(design, part, part === null ? undefined : problems.get(part));
  });

  private readonly showJoints = whenChanged((current: TiledDesign, selected: number | null) => {
    this.joints.update(current, selected);
    this.jointsSection.hidden = current.tiles.joints.length === 0;
  });

  private readonly showFolded = whenChanged((scene: NetScene | null, pattern: readonly PatternTile[] | null) => this.folded.setScene(scene, pattern));

  private readonly showResult = whenChanged((scene: NetScene | null) => {
    this.summary.setScene(scene);
    this.legend.setScene(scene);
    this.summarySection.hidden = !scene?.result;
  });

  private onKey(e: KeyboardEvent): void {
    const { state } = this;
    if (!this.page.isOpen || !state || e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target)) return;
    const { part, tool } = state;
    if (e.key === "Escape") {
      if (this.canvas.stopDrag()) return;
      if (tool) this.on.setTool(null);
      else {
        this.on.selectPart(null);
        this.on.selectJoint(null);
      }
    } else if (e.key.toLowerCase() === "r") {
      this.turn(e.shiftKey ? SMALL_TURN : QUARTER, part, tool);
    } else if ((e.key === "Delete" || e.key === "Backspace") && part !== null) {
      e.preventDefault();
      this.on.removePart(part);
    }
  }

  private turn(degrees: number, part: string | null, tool: Tool | null): void {
    if (tool?.kind === "place" || tool?.kind === "move") this.on.setTool({ ...tool, rot: (tool.rot + degrees) % 360 });
    else if (part !== null) this.on.turnPart(part, degrees);
  }
}

export function isTyping(target: EventTarget | null): boolean {
  const { tagName, type } = (target ?? {}) as Partial<HTMLInputElement>;
  return /^(textarea|select)$/i.test(tagName ?? "") || (/^input$/i.test(tagName ?? "") && !/^(checkbox|range|color)$/.test(type ?? ""));
}
