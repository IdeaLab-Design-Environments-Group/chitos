import type { ThreadCable, ThreadStep } from "../schema/route-result.js";

/** The router says which face of a hole it means; the sentence already does */
function place(label: string): { name: string; side: string | null } {
  const match = /^(.*) \((top|underside)\)$/.exec(label);
  return match ? { name: match[1]!, side: match[2]! } : { name: label, side: null };
}

export function stepText({ action, label, side, length }: ThreadStep): string {
  const at = place(label);
  switch (action) {
    case "solder": return `Solder to ${at.name}${side === "bottom" ? " from underneath" : ""}`;
    case "lay": return `Lay ${side === "bottom" ? "underneath" : "on top"} to ${at.name}, ${length.toFixed(1)} mm`;
    case "pass": return `Pull through ${at.name}${at.side ? ` to the ${at.side}` : ""}`;
    case "end": return `Tie off at ${at.name}`;
  }
}

/** Where a cable starts and ends */
export function cableEnds({ steps }: ThreadCable): { from: string; to: string } {
  const [first, last] = [steps[0], steps[steps.length - 1]];
  return { from: first ? place(first.label).name : "", to: last ? place(last.label).name : "" };
}

export function cableTitle(cable: ThreadCable): string {
  const { from, to } = cableEnds(cable);
  return cable.steps.length === 0 ? "" : `${from} to ${to}`;
}

/** How much there is to thread for a net */
export function netTotal(cables: readonly ThreadCable[]): string {
  const length = cables.reduce((sum, c) => sum + c.length, 0);
  return `${cables.length} ${cables.length === 1 ? "cable" : "cables"}, ${length.toFixed(0)} mm`;
}
