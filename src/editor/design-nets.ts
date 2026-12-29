import type { Tool } from "../design/design-store.js";
import type { Design, DesignNet } from "../schema/design.js";
import { button, el, iconButton, keepFocus } from "../ui/dom.js";
import { sideHead } from "./side-parts.js";

export interface NetHandlers {
  addNet(): void;
  /** False if the name cannot be used */
  renameNet(from: string, to: string): boolean;
  recolourNet(name: string, color: string): void;
  removeNet(name: string): void;
  /** Clicked pads go on the net of a wire tool */
  setTool(tool: Tool | null): void;
  setPad(part: string, pad: string, net: string | null): void;
}

/** The nets. The open one takes the pads that are clicked and shows what is on it. */
export class NetPanel {
  private readonly tally = el("span", "el-side-tally");
  private readonly rows = el("div", "net-list");
  readonly element: HTMLElement;

  constructor(private readonly on: NetHandlers) {
    const add = iconButton("de-sign net-add", "add", "Add a net", () => on.addNet());
    this.element = el("section", "el-side-sect", sideHead("Nets", this.tally, add), this.rows);
  }

  update(design: Design, open: string | null): void {
    this.tally.textContent = String(design.nets.length);
    keepFocus(this.element, () => {
      this.rows.replaceChildren(...design.nets.flatMap((net) => this.row(design, net, net.name === open)));
      if (design.nets.length === 0) this.rows.append(el("p", "el-side-empty", "Add a net, then click the pads it connects."));
    });
  }

  private row(design: Design, { name, color }: DesignNet, open: boolean): HTMLElement[] {
    const pads = design.pads.filter((p) => p.net === name);
    const pick = button("net-item", "", () => this.on.setTool(open ? null : { kind: "wire", net: name }));
    pick.dataset.key = `net ${name}`;
    pick.setAttribute("aria-expanded", String(open));
    pick.append(
      el("i", { className: "net-dot is-large", style: `--net: ${color}` }),
      el("span", "net-item-name", name),
      el("span", "net-item-count", `${pads.length} ${pads.length === 1 ? "pad" : "pads"}`),
    );
    if (!open) return [pick];

    const list = el("ul", "net-pads", ...pads.map(({ part, pad }) => el("li", "net-pad",
      el("span", "", `${part} pad ${pad}`),
      iconButton("de-sign is-bare", "remove", `Take ${part} pad ${pad} off ${name}`, () => this.on.setPad(part, pad, null)))));
    const hint = el("p", "net-hint", "Click pads on the tiles to put them on this net. Click one again to take it off.");
    return [pick, el("div", "net-body", this.settings(name, color), hint, list)];
  }

  private settings(name: string, color: string): HTMLElement {
    const colour = el("input", { className: "net-colour", type: "color", value: color, "data-key": "colour", "aria-label": `Colour of ${name}` });
    colour.addEventListener("change", () => this.on.recolourNet(name, colour.value));
    const field = el("input", { className: "net-name", value: name, "data-key": "name", "aria-label": "Name of the net" });
    field.addEventListener("change", () => {
      if (!this.on.renameNet(name, field.value)) field.value = name;
    });
    field.addEventListener("keydown", (e) => {
      if (e.key === "Enter") field.blur();
    });
    return el("div", "net-settings", colour, field, button("de-link", "Remove", () => this.on.removeNet(name)));
  }
}
