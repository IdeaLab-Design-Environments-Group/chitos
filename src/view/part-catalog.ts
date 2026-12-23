import { COIN_CELL_HOLDER, FAB_NAMES, fabFootprint, wireable } from "../model/fab-library.js";

export interface CatalogPart {
  name: string;
  note: string;
  /** Why no cable can be soldered to it, null for a part that can be placed */
  blocked: string | null;
}

export interface Shelf {
  label: string;
  parts: readonly CatalogPart[];
}

const OFTEN_USED: readonly string[] = ["LED_1206", COIN_CELL_HOLDER, "R_1206", "Button_Omron_B3SN_6.0x6.0mm", "Switch_Slide_Top_CnK_JS102011JCQN_8.5x3.5mm"];

/** First match wins */
const SHELVES: readonly (readonly [string, RegExp])[] = [
  ["LEDs", /^LED/],
  ["Batteries and power", /^Battery|PWRJack/],
  ["Resistors", /^R_/],
  ["Capacitors", /^CP?_/],
  ["Inductors and crystals", /^(L_|Crystal|ECS)/],
  ["Buttons and switches", /^(Button|Switch|Jumper|Potentiometer)/],
  ["Microcontrollers and modules", /^(ESP|RaspberryPi|SeeedStudio|Module|Microchip)/],
  ["Sensors", /^(Sensor|ST_VL|Mic_)/],
  ["Diodes and transistors", /^(Diode|SOD|SOT|TO-|Q_|Bridge)/],
  ["Motor drivers", /^MotorDriver/],
  ["Amplifiers and logic", /^(Amplifier|OpAmp|Comparator|LevelShifter|Multiplexer)/],
  ["Headers and connectors", /^(Pin|Header|Conn|TerminalBlock|MicroSD)/],
  ["Other packages", /^/],
];

function entry(name: string): CatalogPart {
  const check = wireable(name);
  const note = fabFootprint(name)?.note ?? "";
  // some notes only repeat the name
  const plain = (s: string): string => s.replace(/[_\s]+/g, " ");
  return { name, note: plain(note) === plain(name) ? "" : note, blocked: check.ok ? null : check.reason };
}

let all: readonly CatalogPart[] | null = null;
const parts = (): readonly CatalogPart[] => (all ??= FAB_NAMES.map(entry).sort((a, b) => Number(a.blocked !== null) - Number(b.blocked !== null) || a.name.localeCompare(b.name)));

/** Every part by shelf; with a search, only the parts that have all its words */
export function catalog(search = ""): Shelf[] {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const found = parts().filter((p) => words.every((word) => `${p.name} ${p.note}`.toLowerCase().includes(word)));
  const shelfOf = (name: string): string => SHELVES.find(([, match]) => match.test(name))![0];
  const often = words.length > 0 ? [] : OFTEN_USED.map((name) => parts().find((p) => p.name === name)!);
  return [
    { label: "Often used", parts: often },
    ...SHELVES.map(([label]) => ({ label, parts: found.filter((p) => shelfOf(p.name) === label) })),
  ].filter((shelf) => shelf.parts.length > 0);
}
