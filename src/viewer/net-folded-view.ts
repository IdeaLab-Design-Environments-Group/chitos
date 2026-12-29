import type { PatternTile } from "../schema/design.js";
import type { NetScene } from "../design/net-scene.js";
import { el } from "../ui/dom.js";
import { type Layer, LayerBar, prefersReducedMotion, slider, textButton } from "./net-controls.js";
import type { ModelLayers, NetModel } from "./net-model.js";
import { NetStage } from "./net-stage.js";

const LAYERS: readonly Layer<keyof ModelLayers>[] = [
  { key: "cables", text: "Cables", routed: true, on: true },
  { key: "connectors", text: "Connectors", routed: true, on: true },
  { key: "parts", text: "Parts", routed: false, on: true },
];

/** Share of the remaining fold closed in one second is 1 - e^-FOLD_RATE */
const FOLD_RATE = 3;
const FOLD_SNAP = 2e-3;

/** The net in 3D with a slider from flat to folded. Drag turns it, the wheel zooms, a double click frames it again. */
export class NetFoldedView {
  readonly element = el("div", "net-folded");
  private readonly stage: NetStage;
  private readonly bar = new LayerBar(LAYERS, () => this.applyLayers());
  private readonly slider = slider("Fold", (value) => this.setFold(value / 100));
  private readonly amount = el("output", "net-value");
  private readonly button = textButton("Unfold", () => this.animateTo(this.target < 0.5 ? 1 : 0));
  private model: NetModel | null = null;
  /** 0 flat, 1 folded */
  private current = 1;
  private target = 1;

  constructor({ viewCube = false } = {}) {
    this.stage = new NetStage({
      viewCube,
      onFrame: (seconds) => this.ease(seconds),
      onModel: (model) => {
        this.model = model;
        this.applyLayers();
        this.applyFold();
      },
    });
    const controls = el("div", "net-player");
    const name = el("span");
    name.textContent = "Fold";
    controls.append(name, this.slider, this.amount, this.button);
    this.element.append(this.bar.element, this.stage.element, controls);
    this.showFold();
  }

  /** `pattern` tells which way up the solid stands */
  setScene(scene: NetScene | null, pattern: readonly PatternTile[] | null = null): void {
    this.bar.showRouted(Boolean(scene?.result));
    this.stage.setScene(scene, pattern);
  }

  setFold(t: number): void {
    this.target = t;
    this.current = t;
    this.applyFold();
  }

  dispose(): void {
    this.stage.dispose();
  }

  private applyLayers(): void {
    this.model?.setLayers(this.bar.shown);
    this.stage.invalidate();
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
