import type { NetScene } from "../design/net-scene.js";
import type { RouteResult } from "../schema/route-result.js";
import { el } from "../ui/dom.js";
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

/** Whether the route checks out, what is wrong if not, and what it takes to build. Empty until there is one. */
export class NetSummary {
  readonly element = el("section", "net-summary");

  setScene(scene: NetScene | null): void {
    const result = scene?.result;
    if (!result) {
      this.element.replaceChildren();
      return;
    }
    const { text, look } = VERDICTS[verdictOf(result)];
    this.element.replaceChildren(
      el("p", `net-verdict ${look}`, text),
      el("ul", "net-messages", ...messages(result).map((message) => el("li", "net-message", message))),
      el("dl", "net-facts", ...facts(result).flatMap(([term, value]) => [el("dt", "", term), el("dd", "", value)])),
    );
  }
}

/** What the colours and marks mean, limited to what the scene shows */
export class NetLegend {
  readonly element = el("ul", "net-legend");

  setScene(scene: NetScene | null): void {
    this.element.replaceChildren(...(scene ? marks(scene) : []).map(([mark, color, name]) =>
      el("li", "net-legend-row", el("i", { className: `net-swatch ${mark}`, style: `--swatch: ${color}` }), el("span", "", name))));
  }
}

function marks({ faces, components, colors, result }: NetScene): [mark: string, color: string, name: string][] {
  const sides = new Set(faces.flatMap((f) => f.sides.map((s) => s.kind)));
  const all: [boolean | undefined, string, string, string][] = [
    ...Object.keys(colors).map((net): [boolean, string, string, string] => [true, "is-line", netColor(colors, net), net]),
    [result?.nets.some((n) => n.segments.some((s) => s.side === "bottom")), "is-dashed", SEAM_COLOR, "Cable underneath"],
    [result?.holes.some((h) => h.through), "is-dot", HOLE_COLOR, "Drilled hole"],
    [sides.has("hinge"), "is-line", HINGE_COLOR, "Hinge"],
    [sides.has("seam"), "is-dashed is-thin", SEAM_COLOR, "Seam"],
    [sides.has("boundary"), "is-line is-thin", OPEN_COLOR, "Open edge"],
    [components.length > 0, "is-dot", PAD_COLOR, "Pad"],
    [result?.pogoConnectors.some((c) => c.used), "is-housing", HOUSING_COLOR, "Magnetic connector"],
  ];
  return all.flatMap(([shown, ...mark]) => (shown ? [mark] : []));
}
