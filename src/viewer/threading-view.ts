import { cableSizes } from "../threading/cable-geometry.js";
import type { PatternTile } from "../schema/design.js";
import type { NetScene } from "../design/net-scene.js";
import type { NetThreading, ThreadCable, Vec2 } from "../schema/route-result.js";
import { cableTitle, netTotal, stepText } from "../threading/threading-steps.js";
import { el } from "../ui/dom.js";
import { prefersReducedMotion, slider, textButton } from "./net-controls.js";
import { NetFlatView } from "./net-flat-view.js";
import { NetModel } from "./net-model.js";
import { netColor } from "./net-shapes.js";
import { NetStage } from "./net-stage.js";
import { circle, line } from "./net-svg.js";
import { loadPartModels } from "./part-models.js";
import { LYING, type Stance, stanceOf } from "./solid-stance.js";
import { ThreadAnimator, type ThreadPosition } from "./threading-anim.js";

/** mm of cable per second */
const SPEEDS: readonly [string, string][] = [["8", "Slow"], ["20", "Normal"], ["60", "Fast"]];
const NORMAL = "20";
const TO_DO_COLOR = "#b4bac5";
const MARK_COLOR = "#1f6feb";

/** How to thread each net by hand: its cables in order, the current step drawn flat, and the whole thing played in 3D. */
export class ThreadingView {
  readonly element = el("div", "threading");
  private readonly note = el("p", "net-note");
  private readonly panes = el("div", "threading-panes");
  private readonly nets = el("div", "threading-nets");
  private readonly total = el("p", "threading-total");
  private readonly list = el("ol", "threading-cables");
  private readonly caption = el("p", "threading-caption");
  private readonly captionStep = el("strong");
  private readonly captionText = el("span");
  private readonly flat = new NetFlatView({ toolbar: false });
  private readonly stage = new NetStage((seconds) => this.advance(seconds), { viewCube: true });
  private readonly playButton = textButton("Play", () => this.togglePlay());
  private readonly scrubber = slider("Position", (run) => this.seek(run));
  private readonly speed = el("select", "net-select") as HTMLSelectElement;
  private scene: NetScene | null = null;
  private model: NetModel | null = null;
  private stance: Stance = LYING;
  private animator: ThreadAnimator | null = null;
  private net = "";
  private run = 0;
  private playing = false;
  private at: ThreadPosition | null = null;
  private stepRows: HTMLElement[] = [];

  constructor() {
    this.note.textContent = "How to thread each cable shows here once the nets are routed.";
    const side = el("div", "threading-list");
    side.append(this.nets, this.total, this.list);
    const flatPane = el("div", "threading-flat");
    this.flat.setLayers({ cables: false });
    this.caption.append(this.captionStep, this.captionText);
    flatPane.append(this.flat.element, this.caption);
    const foldedPane = el("div", "threading-folded");
    const player = el("div", "net-player");
    this.speed.setAttribute("aria-label", "Speed");
    for (const [value, name] of SPEEDS) {
      const option = el("option") as HTMLOptionElement;
      option.value = value;
      option.textContent = name;
      this.speed.append(option);
    }
    this.speed.value = NORMAL;
    player.append(this.playButton, textButton("Restart", () => this.restart()), this.scrubber, this.speed);
    foldedPane.append(this.stage.element, player);
    this.panes.append(side, flatPane, foldedPane);
    this.element.append(this.note, this.panes);
    this.setScene(null);
  }

  /** `pattern` tells which way up the solid stands */
  setScene(scene: NetScene | null, pattern: readonly PatternTile[] | null = null): void {
    this.scene = scene;
    this.stance = stanceOf(pattern);
    this.flat.setScene(scene);
    const nets = this.threading();
    this.note.hidden = nets.length > 0;
    this.panes.hidden = nets.length === 0;
    if (!nets.some((n) => n.net === this.net)) this.net = nets[0]?.net ?? "";
    this.run = 0;
    this.build();
    this.setPlaying(nets.length > 0 && !prefersReducedMotion());
    if (!scene || nets.length === 0) return;
    void loadPartModels(scene.components.map((c) => c.footprint)).then((arrived) => {
      if (arrived && this.scene === scene) this.build();
    });
  }

  dispose(): void {
    this.scene = null;
    this.animator?.dispose();
    this.animator = null;
    this.model?.dispose();
    this.model = null;
    this.flat.setScene(null);
    this.stage.dispose();
  }

  private threading(): readonly NetThreading[] {
    return this.scene?.result?.threading ?? [];
  }

  private cables(): readonly ThreadCable[] {
    return this.threading().find((n) => n.net === this.net)?.cables ?? [];
  }

  /** The folded model, then the chosen net on it */
  private build(): void {
    this.animator?.dispose();
    this.animator = null;
    this.model?.dispose();
    this.model = this.scene && this.threading().length > 0 ? new NetModel(this.scene, { cables: false }) : null;
    if (this.model) {
      this.stage.content.add(this.model.group);
      this.stage.pose(this.stance);
      this.stage.fit(this.model.corners(1));
    }
    this.showNet();
  }

  private showNet(): void {
    this.animator?.dispose();
    this.animator = null;
    const { scene, model } = this;
    this.nets.replaceChildren(...this.threading().map(({ net }) => this.netButton(net)));
    this.total.textContent = netTotal(this.cables());
    if (scene?.result && model) {
      this.animator = new ThreadAnimator(model, this.net, this.cables(), cableSizes(scene.result.params).wireRadius);
      this.scrubber.max = String(this.animator.total);
    }
    this.at = null;
    this.listCables(-1);
    this.seek(this.run);
  }

  private netButton(net: string): HTMLElement {
    const button = textButton("", () => {
      this.net = net;
      this.run = 0;
      this.showNet();
    });
    button.className = "threading-net";
    button.setAttribute("aria-pressed", String(net === this.net));
    const swatch = el("i", "net-swatch is-dot");
    swatch.setAttribute("style", `--swatch: ${netColor(this.scene?.colors ?? {}, net)}`);
    const name = el("span");
    name.textContent = net;
    button.append(swatch, name);
    return button;
  }

  private togglePlay(): void {
    if (!this.playing && this.animator && this.run >= this.animator.total) this.seek(0);
    this.setPlaying(!this.playing);
  }

  private restart(): void {
    this.seek(0);
    this.setPlaying(true);
  }

  private setPlaying(playing: boolean): void {
    this.playing = playing;
    this.playButton.textContent = playing ? "Pause" : "Play";
    this.stage.invalidate();
  }

  private advance(seconds: number): boolean {
    if (!this.playing || !this.animator) return false;
    this.seek(Math.min(this.animator.total, this.run + Number(this.speed.value) * seconds));
    if (this.run >= this.animator.total) this.setPlaying(false);
    return this.playing;
  }

  private seek(run: number): void {
    this.run = run;
    this.scrubber.value = String(run);
    const at = this.animator?.show(run) ?? null;
    this.stage.invalidate();
    if (at?.cable === this.at?.cable && at?.step === this.at?.step) return;
    if (at?.cable !== this.at?.cable) this.listCables(at?.cable ?? -1);
    this.at = at;
    this.showStep();
  }

  /** The net's cables, the current one opened up into its steps */
  private listCables(current: number): void {
    this.stepRows = [];
    let open: HTMLElement | null = null;
    this.list.replaceChildren(...this.cables().map((cable, i) => {
      const row = el("li");
      const head = textButton("", () => this.seek(this.animator?.startOf(i) ?? 0));
      head.className = i === current ? "threading-cable is-now" : "threading-cable";
      const title = el("span");
      title.textContent = cableTitle(cable);
      const length = el("span", "threading-length");
      length.textContent = `${cable.length.toFixed(0)} mm`;
      head.append(title, length);
      row.append(head);
      if (i !== current) return row;
      open = row;
      const steps = el("ol", "threading-steps");
      this.stepRows = cable.steps.map((step, k) => {
        const button = textButton(stepText(step), () => this.seek(this.animator?.startOf(i, k) ?? 0));
        const item = el("li");
        item.append(button);
        steps.append(item);
        return button;
      });
      row.append(steps);
      return row;
    }));
    (open as HTMLElement | null)?.scrollIntoView({ block: "nearest" });
  }

  private showStep(): void {
    const cable = this.at ? this.cables()[this.at.cable]! : null;
    const current = this.at?.step ?? -1;
    this.stepRows.forEach((row, i) => (row.className = i === current ? "threading-step is-now" : "threading-step"));
    this.captionStep.textContent = cable ? `Step ${current + 1} of ${cable.steps.length}` : "";
    this.captionText.textContent = cable ? stepText(cable.steps[current]!) : "";
    this.drawStep(cable, current);
  }

  /** The current cable on its tile: what is laid, what is being laid, what is still to do */
  private drawStep(cable: ThreadCable | null, current: number): void {
    const { overlay } = this.flat;
    overlay.replaceChildren();
    if (!cable || !this.scene?.result) return;
    const tile = this.scene.faces[cable.steps[0]!.at.face]!;
    this.flat.fit(tile.flat);
    const width = 2 * cableSizes(this.scene.result.params).wireRadius;
    const color = netColor(this.scene.colors, this.net);
    let from: Vec2 = cable.steps[0]!.at.pos;
    cable.steps.forEach((step, i) => {
      const to = step.at.pos;
      if (step.action === "lay") {
        const run = i < current ? "done" : i === current ? "now" : "next";
        const dash: Record<string, string> = step.side === "bottom" ? { "stroke-dasharray": "2 1.2" } : { "stroke-linecap": "round" };
        line(from, to, { "data-run": run, stroke: run === "next" ? TO_DO_COLOR : color, "stroke-width": run === "next" ? width / 2 : width, ...dash }, overlay);
      }
      from = to;
    });
    circle(cable.steps[current]!.at.pos, width * 1.1, { fill: "none", stroke: MARK_COLOR, "stroke-width": 0.6 }, overlay);
  }
}
