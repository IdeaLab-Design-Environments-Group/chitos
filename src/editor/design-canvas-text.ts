import type { PickedPad } from "../design/design-placement.js";
import type { Tool } from "../design/design-store.js";
import type { Check } from "../parts/fab-library.js";

/** What is under the pointer or the keyboard cursor */
export interface Spot {
  tool: Tool | null;
  /** Whether the part being placed fits here, null off the net */
  fit: Check | null;
  pad: PickedPad | null;
  /** Part under the keyboard cursor */
  part: string | null;
  selected: string | null;
  keyboard: boolean;
}

/** One line on what a click or Enter does here */
export function describeSpot({ tool, fit, pad, part, selected, keyboard }: Spot): string {
  const act = keyboard ? "Enter" : "Click";
  if (tool?.kind === "wire") {
    if (!pad) return `${keyboard ? "Move to" : "Click"} the pads that belong on ${tool.net}. Esc stops.`;
    const where = `${pad.part} pad ${pad.pad}`;
    if (pad.net === tool.net) return `${act} takes ${where} off ${tool.net}.`;
    return `${act} puts ${where} on ${tool.net}${pad.net ? `, off ${pad.net}` : ""}.`;
  }
  if (tool) {
    const what = tool.kind === "place" ? tool.footprint : tool.part;
    if (fit && !fit.ok) return `${what} does not fit here: ${fit.reason}.`;
    const verb = keyboard ? "Enter puts" : "Click a tile to put";
    return `${verb} ${what} ${tool.kind === "place" ? "there" : "down"}. R turns it, Esc stops.`;
  }
  if (!keyboard) return selected ? `${selected}: R turns it, Delete removes it, dragging moves it.` : "Click a part to select it, or drag it to move it.";
  if (!part) return "Arrow keys move the cursor.";
  return part === selected ? `${part}: Enter picks it up, R turns it, Delete removes it.` : `${part}: Enter selects it.`;
}
