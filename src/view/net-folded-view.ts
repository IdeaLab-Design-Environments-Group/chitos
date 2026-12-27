import type { PolyMesh } from "../model/design.js";
import type { NetScene } from "../model/net-scene.js";
import { el } from "./dom.js";
import { prefersReducedMotion, slider, textButton, toggle, type Toggle } from "./net-controls.js";
import { NetModel, type ModelLayers } from "./net-model.js";
import { NetStage } from "./net-stage.js";
import { loadPartModels } from "./part-models.js";
import { baseOf, LYING, type Stance, stanceOf } from "./solid-stance.js";

const LAYERS: readonly { key: keyof ModelLayers; text: string; routed: boolean }[] = [
  { key: "cables", text: "Cables", routed: true },
  { key: "connectors", text: "Connectors", routed: true },
  { key: "parts", text: "Parts", routed: false },
];

/** Share of the remaining fold closed in one second is 1 - e^-FOLD_RATE */
const FOLD_RATE = 3;
const FOLD_SNAP = 2e-3;
/** The camera stands still, so it has to see all of these */
const FRAMED_FOLDS = Array.from({ length: 21 }, (_, i) => i / 20);

/** The net in 3D with a slider from flat to folded. Drag turns it, the wheel zooms, a double click frames it again. */
export class NetFoldedView {
  readonly element = el("div", "net-folded");
  private readonly stage = new NetStage((seconds) => this.ease(seconds));
  private readonly toggles: (Toggle & { key: keyof ModelLayers; routed: boolean })[] = [];
  private readonly slider = slider("Fold", (value) => this.setFold(value / 100));
  private readonly amount = el("output", "net-value");
  private readonly button = textButton("Unfold", () => this.animateTo(this.target < 0.5 ? 1 : 0));
  private layers: ModelLayers = { cables: true, connectors: true, parts: true };
  private scene: NetScene | null = null;
  private model: NetModel | null = null;
  private stance: Stance = LYING;
  private current = 1;
  private target = 1;
  private foldCb: ((t: number) => void) | null = null;

  constructor() {
    const bar = el("div", "net-toolbar");
    for (const { key, text, routed } of LAYERS) {
      const made = toggle(key, text, (on) => this.setLayers({ [key]: on }));
      made.box.checked = true;
      made.item.hidden = routed;
      this.toggles.push({ key, routed, ...made });
      bar.append(made.item);
    }
    const controls = el("div", "net-player");
    const name = el("span");
    name.textContent = "Fold";
    controls.append(name, this.slider, this.amount, this.button);
    this.element.append(bar, this.stage.element, controls);
    this.showFold();
  }

  /** 0 flat, 1 folded */
  get fold(): number {
    return this.current;
  }

  /** Called with every change of the fold */
  onFold(cb: (t: number) => void): void {
    this.foldCb = cb;
  }

  /** `mesh` is the file the tiles were made from, to show the solid the same way up */
  setScene(scene: NetScene | null, mesh: PolyMesh | null = null): void {
    this.scene = scene;
    this.stance = (scene && mesh && stanceOf(scene.faces, mesh)) ?? LYING;
    for (const { item, routed } of this.toggles) item.hidden = routed && !scene?.result;
    this.rebuild();
    if (!scene) return;
    void loadPartModels(scene.components.map((c) => c.footprint)).then((arrived) => {
      if (arrived && this.scene === scene) this.rebuild();
    });
  }

  setFold(t: number): void {
    this.target = t;
    this.current = t;
    this.applyFold();
    this.foldCb?.(t);
  }

  setLayers(layers: Partial<ModelLayers>): void {
    this.layers = { ...this.layers, ...layers };
    for (const { key, box } of this.toggles) box.checked = this.layers[key];
    this.model?.setLayers(this.layers);
    this.stage.invalidate();
  }

  dispose(): void {
    this.scene = null;
    this.model?.dispose();
    this.model = null;
    this.stage.dispose();
  }

  private rebuild(): void {
    this.model?.dispose();
    this.model = this.scene && new NetModel(this.scene, { base: baseOf(this.scene.faces, this.stance) });
    if (this.model) {
      this.stage.content.add(this.model.group);
      this.model.setLayers(this.layers);
      this.stage.pose(this.stance);
      this.stage.fit(FRAMED_FOLDS.flatMap((t) => this.model!.corners(t)));
    }
    this.applyFold();
  }

  private animateTo(t: number): void {
    if (prefersReducedMotion()) {
      this.setFold(t);
      return;
    }
    this.target = t;
    this.showFold();
    this.stage.invalidate();
  }

  private ease(seconds: number): boolean {
    if (this.current === this.target) return false;
    const next = this.target + (this.current - this.target) * Math.exp(-FOLD_RATE * seconds);
    this.current = Math.abs(next - this.target) < FOLD_SNAP ? this.target : next;
    this.applyFold();
    this.foldCb?.(this.current);
    return this.current !== this.target;
  }

  private applyFold(): void {
    this.model?.setFold(this.current);
    this.stage.invalidate();
    this.showFold();
  }

  private showFold(): void {
    const percent = Math.round(this.current * 100);
    // rounding must not move the thumb under the user's hand
    if (Math.round(Number(this.slider.value)) !== percent) this.slider.value = String(percent);
    this.amount.textContent = `${percent} %`;
    this.button.textContent = this.target < 0.5 ? "Fold" : "Unfold";
  }
}
