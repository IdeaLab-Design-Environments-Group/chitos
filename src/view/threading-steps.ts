import type { ThreadCable, ThreadStep } from "../model/route-result.js";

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
export function cableTitle({ steps }: ThreadCable): string {
  if (steps.length === 0) return "";
  return `${place(steps[0]!.label).name} to ${place(steps[steps.length - 1]!.label).name}`;
}
