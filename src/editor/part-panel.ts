import { fabFootprint } from "../parts/fab-library.js";
import type { Design, DesignPart } from "../schema/design.js";
import { button, el, iconButton, keepFocus } from "../ui/dom.js";
import { choice, sideHead } from "./side-parts.js";

export interface PartHandlers {
  turnPart(id: string, degrees: number): void;
  setTurn(id: string, rot: number): void;
  removePart(id: string): void;
  /** Null takes the pad off its net */
  setPad(part: string, pad: string, net: string | null): void;
}

/** The selected part: its turn, and the net of each pad */
export class PartPanel {
  readonly element = el("section", { className: "el-side-sect part-panel", hidden: true });

  constructor(private readonly on: PartHandlers) {}

  update(design: Design, selected: string | null, problem: string | undefined): void {
    const part = design.parts.find((p) => p.id === selected);
    this.element.hidden = !part;
    keepFocus(this.element, () => this.element.replaceChildren(...(part ? this.content(design, part, problem) : [])));
  }

  private content(design: Design, part: DesignPart, problem: string | undefined): HTMLElement[] {
    const remove = button("de-link", "Remove", () => this.on.removePart(part.id));
    remove.title = "Remove this part (Delete)";
    return [
      sideHead(part.id, remove),
      el("p", "part-panel-name", part.footprint),
      ...(problem === undefined ? [] : [el("p", "part-panel-problem", `Does not fit: ${problem}.`)]),
      this.turn(part),
      ...this.pads(design, part),
    ];
  }

  private turn({ id, rot }: DesignPart): HTMLElement {
    const value = String(Math.round((((rot % 360) + 360) % 360) * 10) / 10);
    const angle = el("input", { className: "de-number", type: "number", step: "15", value, "data-key": "turn", "aria-label": `Turn of ${id} in degrees` });
    angle.addEventListener("change", () => this.on.setTurn(id, angle.value.trim() === "" ? Number.NaN : Number(angle.value)));
    const left = iconButton("de-sign", "turnLeft", "Turn left 90° (R)", () => this.on.turnPart(id, 90));
    const right = iconButton("de-sign", "turnRight", "Turn right 90°", () => this.on.turnPart(id, -90));
    left.dataset.key = "left";
    right.dataset.key = "right";
    return el("div", "part-turn", el("span", "part-turn-label", "Turned"), angle, el("span", "", "°"), left, right);
  }

  private pads({ pads, nets }: Design, { id, footprint }: DesignPart): HTMLElement[] {
    const names = [...new Set(fabFootprint(footprint)?.pads.map((p) => p.name))].filter((name) => name !== "");
    names.sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
    const options = [["", "Not connected"], ...nets.map((n) => [n.name, n.name])] as [string, string][];
    return names.map((pad) => {
      const net = pads.find((p) => p.part === id && p.pad === pad)?.net ?? "";
      const color = nets.find((n) => n.name === net)?.color;
      const dot = el("i", net ? { className: "net-dot", style: `--net: ${color ?? ""}` } : "net-dot is-empty");
      return el("label", "part-pad", el("span", "part-pad-name", `Pad ${pad}`), dot,
        choice(`pad ${pad}`, options, net, (value) => this.on.setPad(id, pad, value || null)));
    });
  }
}
