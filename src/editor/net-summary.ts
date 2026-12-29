import type { NetScene } from "../design/net-scene.js";
import type { RouteResult } from "../schema/route-result.js";
import { el, renderDefinitionList } from "../ui/dom.js";
import { HINGE_COLOR, HOLE_COLOR, HOUSING_COLOR, netColor, OPEN_COLOR, PAD_COLOR, SEAM_COLOR } from "../viewer/net-shapes.js";
import { padsLeftOut, type Verdict, verdictOf } from "./route-verdict.js";

const VERDICTS: Readonly<Record<Verdict, { text: string; look: string }>> = {
  ok: { text: "Verified", look: "is-ok" },
  incomplete: { text: "Incomplete", look: "is-warn" },
  failed: { text: "Not verified", look: "is-bad" },
};

function messages({ verification: { shorts, nets, messages } }: RouteResult): string[] {
  const open = nets.filter((n) => !n.connected).map((n) => `${n.name} reaches ${n.reached} of ${n.terminals} pads`);
  return [...shorts, ...open, ...messages];
}

function facts(result: RouteResult): [string, string][] {
  const pieces = (net: string): string => {
    const count = result.threading.find((t) => t.net === net)?.cables.length ?? 0;
    return `${count} ${count === 1 ? "piece" : "pieces"}`;
  };
  const left = padsLeftOut(result);
  return [
    ...(left ? [["Pads left out", left] as [string, string]] : []),
    ...result.nets.map((n): [string, string] => [`${n.name} cable`, `${n.length.toFixed(0)} mm in ${pieces(n.name)}`]),
    ["Holes to drill", String(result.holes.filter((h) => h.through).length)],
    ["Connectors", String(result.pogoConnectors.filter((c) => c.used).length)],
  ];
}

/** Whether the route checks out, what is wrong if not, and what it takes to build */
export class NetSummary {
  readonly element = el("section", "net-summary");
  private readonly verdict = el("p", "net-verdict");
  private readonly problems = el("ul", "net-messages");
  private readonly list = el("dl", "net-facts") as HTMLDListElement;

  constructor() {
    this.element.append(this.verdict, this.problems, this.list);
    this.setScene(null);
  }

  setScene(scene: NetScene | null): void {
    const result = scene?.result ?? null;
    const verdict = result && VERDICTS[verdictOf(result)];
    this.verdict.textContent = verdict?.text ?? "Not routed yet";
    this.verdict.className = `net-verdict ${verdict?.look ?? ""}`.trim();
    this.problems.replaceChildren(...(result ? messages(result) : []).map((text) => {
      const item = el("li", "net-message");
      item.textContent = text;
      return item;
    }));
    renderDefinitionList(this.list, result ? facts(result) : []);
  }
}

/** What the colours and marks mean, limited to what the scene shows */
export class NetLegend {
  readonly element = el("ul", "net-legend");

  setScene(scene: NetScene | null): void {
    this.element.replaceChildren();
    if (!scene) return;
    const { result, components, colors } = scene;
    const sides = new Set(scene.faces.flatMap((f) => f.sides.map((s) => s.kind)));
    for (const net of Object.keys(colors)) this.add("is-line", netColor(colors, net), net);
    if (result?.nets.some((n) => n.segments.some((s) => s.side === "bottom"))) this.add("is-dashed", SEAM_COLOR, "Cable underneath");
    if (result?.holes.some((h) => h.through)) this.add("is-dot", HOLE_COLOR, "Drilled hole");
    if (sides.has("hinge")) this.add("is-line", HINGE_COLOR, "Hinge");
    if (sides.has("seam")) this.add("is-dashed is-thin", SEAM_COLOR, "Seam");
    if (sides.has("boundary")) this.add("is-line is-thin", OPEN_COLOR, "Open edge");
    if (components.length > 0) this.add("is-dot", PAD_COLOR, "Pad");
    if (result?.pogoConnectors.some((c) => c.used)) this.add("is-housing", HOUSING_COLOR, "Magnetic connector");
  }

  private add(mark: string, color: string, text: string): void {
    const row = el("li", "net-legend-row");
    const swatch = el("i", `net-swatch ${mark}`);
    swatch.setAttribute("style", `--swatch: ${color}`);
    const name = el("span");
    name.textContent = text;
    row.append(swatch, name);
    this.element.append(row);
  }
}
