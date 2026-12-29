import { partProblems } from "../design/design-checks.js";
import { type DesignState, shownRoute, type TiledDesign, type Tool } from "../design/design-store.js";
import type { PatternTile } from "../schema/design.js";
import type { NetScene } from "../design/net-scene.js";
import { type CanvasHandlers, DesignCanvas } from "./design-canvas.js";
import { button, text, whenChanged } from "./design-dom.js";
import { HistoryButtons, type HistoryHandlers } from "./design-history.js";
import { type NetHandlers, NetPanel } from "./design-nets.js";
import { type FoldedLoader, FoldedPane } from "./design-folded.js";
import { DesignPage } from "./design-page.js";
import { circuitNote, RouteBar, type RouteHandlers } from "./design-route-bar.js";
import { splitPanes } from "./design-split.js";
import { el } from "../ui/dom.js";
import { type JointHandlers, JointList } from "./joint-list.js";
import { NetLegend, NetSummary } from "./net-summary.js";
import { PartList } from "./part-list.js";
import { PartMenu } from "./part-menu.js";
import { type PartHandlers, PartPanel } from "./part-panel.js";

export interface EditorHandlers extends CanvasHandlers, HistoryHandlers, RouteHandlers, PartHandlers, JointHandlers, Omit<NetHandlers, "pickNet"> {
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
  readonly page: DesignPage;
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
  private readonly stale = text("p", "route-stale", "From before your last change");
  private readonly status = text("p", "el-status status", "");
  private readonly needDesign: readonly HTMLElement[];
  private state: DesignState | null = null;
  private scene: NetScene | null = null;

  constructor(private readonly on: EditorHandlers, loadFolded?: FoldedLoader) {
    this.page = new DesignPage("electronics", "Electronics", (open) => {
      if (open) this.showFolded(this.scene, this.state?.current?.design.pattern ?? null);
      else on.closed();
    });
    this.menu = new PartMenu((footprint) => {
      on.setTool({ kind: "place", footprint, rot: 0 });
      this.canvas.focus();
    });
    this.history = new HistoryButtons(on);
    const fill = button("de-button", "Fill: LED at every corner + coin cell", () => on.fill());
    fill.title = "Replaces all parts";
    this.clear = button("de-button is-danger", "Remove all parts", () => on.removeAllParts());
    const toolbar = el("div", "de-toolbar");
    toolbar.append(this.menu.element, fill, this.history.element, this.clear);

    this.nets = new NetPanel({ ...bindNets(on), pickNet: (net) => on.setTool(net === null ? null : { kind: "wire", net }) });
    this.parts = new PartList((id) => on.selectPart(id));
    this.part = new PartPanel(on);
    const left = el("aside", "el-side");
    left.setAttribute("aria-label", "Nets and parts");
    left.append(this.nets.element, this.part.element, this.parts.element);

    this.routeBar = new RouteBar(on);
    this.canvas = new DesignCanvas(on);
    this.folded = new FoldedPane(loadFolded);
    const middle = el("div", "de-middle");
    middle.append(this.routeBar.element, splitPanes(this.canvas.element, this.folded.element, NET_SHARE));

    this.summarySection = section("Routing", this.stale, this.summary.element);
    this.joints = new JointList(on);
    this.jointsSection = section("Joints", this.joints.element);
    const right = el("aside", "el-tools");
    right.setAttribute("aria-label", "Routing and joints");
    right.append(this.summarySection, this.jointsSection);

    const workspace = el("div", "el-workspace");
    workspace.append(left, middle, right);
    this.status.setAttribute("role", "status");
    const footer = el("div", "el-footer-row");
    footer.append(this.legend.element, this.status);
    this.page.body.append(toolbar, workspace, footer);
    this.needDesign = [toolbar, workspace];
    document.addEventListener("keydown", (e) => this.onKey(e));
  }

  update(state: DesignState, scene: NetScene | null): void {
    this.state = state;
    this.scene = scene;
    const { current, part, joint, tool, busy, status } = state;
    const problems = this.problemsOf(current);
    const stale = shownRoute(state)?.outOfDate ?? false;
    for (const node of this.needDesign) node.inert = !current;
    this.menu.update(tool?.kind === "place" ? tool.footprint : null);
    this.history.update(state);
    this.clear.disabled = !current || current.design.parts.length === 0;
    if (current) {
      this.showDesign(current, part, tool?.kind === "wire" ? tool.net : null, problems);
      this.showJoints(current, joint);
    }
    this.routeBar.update(state);
    this.canvas.update(state, scene, problems, stale);
    if (this.page.isOpen) this.showFolded(scene, current?.design.pattern ?? null);
    this.showResult(scene);
    this.page.note.textContent = circuitNote(state);
    this.stale.hidden = !stale;
    this.summarySection.classList.toggle("is-stale", stale);
    this.status.textContent = busy ? `${busy}…` : status.msg;
    this.status.className = `el-status status ${busy ? "is-busy" : status.kind}`;
  }

  private known: { current: TiledDesign; problems: ReadonlyMap<string, string> } | null = null;

  private problemsOf(current: TiledDesign | null): ReadonlyMap<string, string> {
    if (!current) return NO_PROBLEMS;
    if (this.known?.current !== current) this.known = { current, problems: partProblems(current.design, current.tiles.faces) };
    return this.known.problems;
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

function bindNets(on: EditorHandlers): Omit<NetHandlers, "pickNet"> {
  return {
    addNet: () => on.addNet(),
    renameNet: (from, to) => on.renameNet(from, to),
    recolourNet: (name, color) => on.recolourNet(name, color),
    removeNet: (name) => on.removeNet(name),
    setPad: (part, pad, net) => on.setPad(part, pad, net),
  };
}

function section(title: string, ...content: HTMLElement[]): HTMLElement {
  const node = el("section", "el-side-sect");
  const head = el("div", "el-side-head");
  head.append(text("h3", "el-side-title", title));
  node.append(head, ...content);
  return node;
}

export function isTyping(target: EventTarget | null): boolean {
  const { tagName, type } = (target ?? {}) as Partial<HTMLInputElement>;
  return /^(textarea|select)$/i.test(tagName ?? "") || (/^input$/i.test(tagName ?? "") && !/^(checkbox|range|color)$/.test(type ?? ""));
}
