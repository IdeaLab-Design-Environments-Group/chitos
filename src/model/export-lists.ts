import { cableLevels, cablePath, cableSizes, pathLength } from "./cable-geometry.js";
import { usedConnectors } from "./export-drill.js";
import { COIN_CELL_HOLDER } from "./fab-library.js";
import { jointName } from "./net-outlines.js";
import type { NetScene } from "./net-scene.js";
import type { RouteResult, ThreadCable } from "./route-result.js";
import { cableEnds, stepText } from "./threading-steps.js";

/** mm of extra cable at each end, to strip, hold while soldering and trim */
export const END_ALLOWANCE = 10;
const CABLE = "22 AWG hookup wire (UL1007, 1.57 mm)";
const PLACES = ", ";

/** Mating halves share the pair code, which goes up with the pins */
function edacNumbers(pins: number): { male: string; female: string } {
  const [count, pair] = [String(pins).padStart(2, "0"), String(pins + 6).padStart(2, "0")];
  return { male: `MPM-VB0-1${count}-2R${pair}-A00`, female: `MPF-VB0-1${count}-2P${pair}-A00` };
}

/** What to cut from the reel, in whole mm */
export function cutLength(cable: ThreadCable, params: RouteResult["params"]): number {
  return Math.ceil(pathLength(cablePath(cable, cableLevels(cableSizes(params).wireRadius))) + 2 * END_ALLOWANCE);
}

function csv(rows: readonly (readonly (string | number)[])[]): string {
  const cell = (value: string | number): string => {
    // a spreadsheet would run a name that starts like a formula
    const text = typeof value === "string" && /^[=+\-@\t\r]/.test(value) ? `'${value}` : String(value);
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return rows.map((row) => `${row.map(cell).join(",")}\r\n`).join("");
}

function groupBy<T>(items: readonly T[], key: (item: T) => string): [string, T[]][] {
  const groups = new Map<string, T[]>();
  for (const item of items) groups.set(key(item), [...(groups.get(key(item)) ?? []), item]);
  return [...groups];
}

/** Everything to order or take from the shelf */
export function partsListCsv({ scene }: { scene: NetScene }): string {
  const { components, joints, result } = scene;
  const parts = groupBy(components, (c) => c.footprint).map(([footprint, group]) =>
    ["part", footprint, group.length, "pcs", group.map((c) => c.id).join(PLACES), ""]);
  const holders = components.filter((c) => c.footprint === COIN_CELL_HOLDER);
  const cells = holders.length > 0 ? [["part", "CR2032 coin cell", holders.length, "pcs", holders.map((c) => c.id).join(PLACES), "goes in the holder"]] : [];
  const connectors = groupBy(usedConnectors(scene), (c) => String(c.pins)).flatMap(([pins, group]) => {
    const { male, female } = edacNumbers(Number(pins));
    const places = group.map((c) => jointName(joints, c.joint)).join(PLACES);
    return [[male, "male"], [female, "female"]].map(([number, half]) =>
      ["connector", number!, group.length, "pcs", places, `EDAC magnetic pogo, ${half}, ${pins} pins`]);
  });
  const cables = result?.threading.filter((t) => t.cables.length > 0).map(({ net, cables }) =>
    ["cable", CABLE, cables.reduce((sum, c) => sum + cutLength(c, result.params), 0), "mm", net,
      `${cables.length} ${cables.length === 1 ? "piece" : "pieces"}, ${END_ALLOWANCE} mm extra at each end included`]) ?? [];
  return csv([["Kind", "Item", "Quantity", "Unit", "Used for", "Note"], ...parts, ...cells, ...connectors, ...cables]);
}

/** Every cable to cut, in the order they are threaded */
export function cableListCsv({ scene: { result, colors } }: { scene: NetScene }): string {
  const rows = result?.threading.flatMap(({ net, cables }) => cables.map((cable, i) => {
    const { from, to } = cableEnds(cable);
    const holes = cable.steps.filter((s) => s.action === "pass").map((s) => /\d+/.exec(s.label)?.[0] ?? s.label);
    return [
      `${net} ${i + 1}`, net, colors[net] ?? "", cable.steps[0]?.at.face ?? "", from, to, cable.length.toFixed(1), cutLength(cable, result.params),
      holes.join(PLACES), cable.steps.map((s, k) => `${k + 1}. ${stepText(s)}`).join("; "),
    ];
  })) ?? [];
  return csv([["Cable", "Net", "Colour", "Tile", "From", "To", "Routed length mm", "Cut length mm", "Holes", "Steps"], ...rows]);
}
