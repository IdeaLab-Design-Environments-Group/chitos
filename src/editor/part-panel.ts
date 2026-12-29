import type { Design, DesignPart } from "../schema/design.js";
import { fabFootprint } from "../parts/fab-library.js";
import { button, keepFocus, iconButton, text } from "./design-dom.js";
import { el } from "../ui/dom.js";

export interface PartHandlers {
  turnPart(id: string, degrees: number): void;
  setTurn(id: string, rot: number): void;
  removePart(id: string): void;
  /** Null takes the pad off its net */
  setPad(part: string, pad: string, net: string | null): void;
}

/** The selected part: its turn, and the net of each pad */
export class PartPanel {
  readonly element = el("section", "el-side-sect part-panel");

  constructor(private readonly on: PartHandlers) {
    this.element.hidden = true;
  }

  update(design: Design, selected: string | null, problem: string | undefined): void {
    const part = design.parts.find((p) => p.id === selected);
    this.element.hidden = !part;
    if (!part) {
      this.element.replaceChildren();
      return;
    }
    keepFocus(this.element, () => {
      const head = el("div", "el-side-head");
      const remove = button("de-link", "Remove", () => this.on.removePart(part.id));
      remove.title = "Remove this part (Delete)";
      head.append(text("h3", "el-side-title", part.id), remove);
      this.element.replaceChildren(head, text("p", "part-panel-name", part.footprint));
      if (problem !== undefined) this.element.append(text("p", "part-panel-problem", `Does not fit: ${problem}.`));
      this.element.append(this.turn(part), ...this.pads(design, part));
    });
  }

  private turn({ id, rot }: DesignPart): HTMLElement {
    const row = el("div", "part-turn");
    const angle = el("input", "de-number") as HTMLInputElement;
    angle.type = "number";
    angle.step = "15";
    angle.dataset.key = "turn";
    angle.setAttribute("aria-label", `Turn of ${id} in degrees`);
    angle.value = String(Math.round((((rot % 360) + 360) % 360) * 10) / 10);
    angle.addEventListener("change", () => this.on.setTurn(id, angle.value.trim() === "" ? Number.NaN : Number(angle.value)));
    const left = iconButton("de-sign", "turnLeft", "Turn left 90° (R)", () => this.on.turnPart(id, 90));
    const right = iconButton("de-sign", "turnRight", "Turn right 90°", () => this.on.turnPart(id, -90));
    left.dataset.key = "left";
    right.dataset.key = "right";
    row.append(text("span", "part-turn-label", "Turned"), angle, text("span", "", "°"), left, right);
    return row;
  }

  private pads(design: Design, { id, footprint }: DesignPart): HTMLElement[] {
    const names = [...new Set((fabFootprint(footprint)?.pads ?? []).map((p) => p.name).filter((name) => name !== ""))];
    names.sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
    return names.map((pad) => {
      const net = design.pads.find((p) => p.part === id && p.pad === pad)?.net ?? "";
      const row = el("label", "part-pad");
      const dot = el("i", net ? "net-dot" : "net-dot is-empty");
      if (net) dot.setAttribute("style", `--net: ${design.nets.find((n) => n.name === net)?.color ?? ""}`);
      const select = el("select", "de-select") as HTMLSelectElement;
      select.dataset.key = `pad ${pad}`;
      for (const [value, label] of [["", "Not connected"], ...design.nets.map((n) => [n.name, n.name])] as [string, string][]) {
        const option = text("option", "", label) as HTMLOptionElement;
        option.value = value;
        select.append(option);
      }
      select.value = net;
      select.addEventListener("change", () => this.on.setPad(id, pad, select.value || null));
      row.append(text("span", "part-pad-name", `Pad ${pad}`), dot, select);
      return row;
    });
  }
}
