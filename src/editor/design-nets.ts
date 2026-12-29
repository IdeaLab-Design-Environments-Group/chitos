import type { Design, DesignNet } from "../schema/design.js";
import { button, keepFocus, iconButton, text } from "./design-dom.js";
import { el } from "../ui/dom.js";

export interface NetHandlers {
  addNet(): void;
  /** False if the name cannot be used */
  renameNet(from: string, to: string): boolean;
  recolourNet(name: string, color: string): void;
  removeNet(name: string): void;
  /** The net that clicked pads go on, null to stop */
  pickNet(name: string | null): void;
  setPad(part: string, pad: string, net: string | null): void;
}

/** The nets. The open one takes the pads that are clicked and shows what is on it. */
export class NetPanel {
  readonly element = el("section", "el-side-sect");
  private readonly tally = text("span", "el-side-tally", "");
  private readonly rows = el("div", "net-list");

  constructor(private readonly on: NetHandlers) {
    const head = el("div", "el-side-head");
    const add = iconButton("de-sign net-add", "add", "Add a net", () => on.addNet());
    head.append(text("h3", "el-side-title", "Nets"), this.tally, add);
    this.element.append(head, this.rows);
  }

  update(design: Design, open: string | null): void {
    this.tally.textContent = String(design.nets.length);
    keepFocus(this.element, () => {
      this.rows.replaceChildren(...design.nets.flatMap((net) => this.row(design, net, net.name === open)));
      if (design.nets.length === 0) this.rows.append(text("p", "el-side-empty", "Add a net, then click the pads it connects."));
    });
  }

  private row(design: Design, net: DesignNet, open: boolean): HTMLElement[] {
    const pads = design.pads.filter((p) => p.net === net.name);
    const pick = button("net-item", "", () => this.on.pickNet(open ? null : net.name));
    pick.dataset.key = `net ${net.name}`;
    pick.setAttribute("aria-expanded", String(open));
    const dot = el("i", "net-dot is-large");
    dot.setAttribute("style", `--net: ${net.color}`);
    pick.append(dot, text("span", "net-item-name", net.name), text("span", "net-item-count", `${pads.length} ${pads.length === 1 ? "pad" : "pads"}`));
    if (!open) return [pick];

    const body = el("div", "net-body");
    body.append(this.settings(net), text("p", "net-hint", "Click pads on the tiles to put them on this net. Click one again to take it off."));
    const list = el("ul", "net-pads");
    list.append(...pads.map(({ part, pad }) => {
      const item = el("li", "net-pad");
      const off = iconButton("de-sign is-bare", "remove", `Take ${part} pad ${pad} off ${net.name}`, () => this.on.setPad(part, pad, null));
      item.append(text("span", "", `${part} pad ${pad}`), off);
      return item;
    }));
    body.append(list);
    return [pick, body];
  }

  private settings({ name, color }: DesignNet): HTMLElement {
    const row = el("div", "net-settings");
    const colour = el("input", "net-colour") as HTMLInputElement;
    colour.type = "color";
    colour.value = color;
    colour.dataset.key = "colour";
    colour.setAttribute("aria-label", `Colour of ${name}`);
    colour.addEventListener("change", () => this.on.recolourNet(name, colour.value));
    const field = el("input", "net-name") as HTMLInputElement;
    field.value = name;
    field.dataset.key = "name";
    field.setAttribute("aria-label", "Name of the net");
    field.addEventListener("change", () => {
      if (!this.on.renameNet(name, field.value)) field.value = name;
    });
    field.addEventListener("keydown", (e) => {
      if (e.key === "Enter") field.blur();
    });
    row.append(colour, field, button("de-link", "Remove", () => this.on.removeNet(name)));
    return row;
  }
}
