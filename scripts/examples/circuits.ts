/** The circuits of the microcontroller examples */
import { addNet, addPart, assignPad } from "../../src/design/design-commands.js";
import type { Design } from "../../src/schema/design.js";
import { fitsOnTile } from "../../src/design/placed-components.js";
import { area, inPolygon } from "../../src/geometry/polygon.js";
import type { Tile, Vec2 } from "../../src/schema/route-result.js";

export interface CircuitPart {
  footprint: string;
  /** Place in walk(), 0 the board's own tile */
  stop: number;
  /** Degrees, on top of the quarter turns tried */
  turn?: number;
  /** Net by pad */
  pads: Readonly<Record<string, string>>;
}

const TURNS = [0, 90, 180, 270];
/** mm between places tried, and how many to each side */
const STEP = 2.5;
const REACH = 14;

/** Pads of the sockets, by what the board has there */
const XIAO = { D0: "1", D1: "2", D2: "3", D10: "11", V3: "12", GND: "13", V5: "14" };
const PICO = { GP0: "1", ADC0: "31", V3: "36", GND: "38" };

const socket = <Pins extends Record<string, string>>(footprint: string, pins: Pins) => (nets: Partial<Record<keyof Pins, string>>): CircuitPart =>
  ({ footprint, stop: 0, pads: Object.fromEntries(Object.entries(nets).map(([pin, net]) => [pins[pin]!, net as string])) });
const xiao = socket("Module_XIAO_Generic_SocketSMD", XIAO);
const picoW = socket("RaspberryPi_PicoW_SocketSMD", PICO);
const button = (stop: number, net: string): CircuitPart => ({ footprint: "Button_Omron_B3SN_6.0x6.0mm", stop, pads: { 1: net, 2: "GND" } });
const resistor = (stop: number, a: string, b: string): CircuitPart => ({ footprint: "R_1206", stop, pads: { 1: a, 2: b } });
/** An LED with its resistor on the ground side */
const led = (stop: number, net: string): CircuitPart[] =>
  [{ footprint: "LED_1206", stop, pads: { 2: net, 1: `K${stop}` } }, resistor(stop, `K${stop}`, "GND")];
/** WS2812B pixels in a row, each passing the data on to the next */
const pixels = (stops: readonly number[], data: string): CircuitPart[] =>
  stops.map((stop, i) => ({
    footprint: "LED_ADDR_Worldsemi_WS2812B",
    stop,
    pads: { 1: "PWR", 3: "GND", 4: i === 0 ? data : `${data}${i}`, ...(i < stops.length - 1 && { 2: `${data}${i + 1}` }) },
  }));

const lamp = (stops: readonly number[]): CircuitPart[] => stops.flatMap((stop) => led(stop, "LAMP"));
/** A sensor that changes its resistance, in a 1206 package, and the fixed resistor below it */
const divider = (stop: number, net: string): CircuitPart[] => [resistor(stop, "PWR", net), resistor(stop, net, "GND")];

/** By example slug */
export const CIRCUITS: Readonly<Record<string, readonly CircuitPart[]>> = {
  "mood-light": [
    // turned to leave room for connectors at all three sides
    { ...xiao({ V5: "PWR", GND: "GND", D0: "DATA" }), turn: 30 },
    ...pixels([1, 2, 3], "DATA").map((pixel) => ({ ...pixel, turn: 90 })),
  ],
  "pixel-cube": [xiao({ V5: "PWR", GND: "GND", D0: "DATA", D10: "BTN" }), button(0, "BTN"), ...pixels([1, 2, 3, 4, 5], "DATA")],
  "pixel-octahedron": [xiao({ V5: "PWR", GND: "GND", D0: "DATA" }), ...pixels([1, 2, 3, 4, 5, 6, 7], "DATA")],
  "traffic-light": [xiao({ GND: "GND", D0: "RED", D1: "AMBER", D2: "GREEN", D10: "BTN" }), ...led(1, "RED"), ...led(2, "AMBER"), ...led(3, "GREEN"), button(0, "BTN")],
  "night-light": [xiao({ V3: "PWR", GND: "GND", D0: "LIGHT", D1: "LAMP" }), ...divider(1, "LIGHT"), ...lamp([2, 3])],
  dimmer: [
    xiao({ V3: "PWR", GND: "GND", D0: "KNOB", D1: "LAMP" }),
    { footprint: "Potentiometer_TT_Model-23_4.5x5.0x3.0mm", stop: 0, pads: { 1: "GND", 2: "KNOB", 3: "PWR" } },
    ...lamp([1, 2]),
  ],
  "weather-cube": [picoW({ V3: "PWR", GND: "GND", ADC0: "TEMP", GP0: "LAMP" }), ...divider(1, "TEMP"), ...lamp([2, 3])],
};

/** The tiles from the largest on, each next to the last or to one before it */
function walk(faces: readonly Tile[]): Tile[] {
  const bySize = [...faces].sort((a, b) => Math.round(area(b.flat)) - Math.round(area(a.flat)));
  const order = [bySize[0]!];
  while (order.length < faces.length) {
    const left = bySize.filter((t) => !order.includes(t));
    const beside = (from: Tile): Tile | undefined => left.find((t) => from.sides.some((s) => s.partnerFace === t.id));
    order.push([...order].reverse().map(beside).find(Boolean) ?? left[0]!);
  }
  return order;
}

/** Puts each part as near the middle of its tile as the ones before let it */
export function placeCircuit(design: Design, faces: readonly Tile[], circuit: readonly CircuitPart[]): Design {
  const order = walk(faces);
  const placed = circuit.reduce((d, { footprint, stop, turn = 0, pads }) => {
    const tile = order[stop]!;
    const spot = spots(tile).flatMap((pos) => TURNS.map((rot) => ({ footprint, tile: tile.id, pos, rot: (rot + turn) % 360 })))
      .find((part) => fitsOnTile(d, faces, { id: "", ...part }).ok);
    if (!spot) throw new Error(`${design.name}: no room for ${footprint}`);
    const added = addPart(d, spot);
    const { id } = added.parts.at(-1)!;
    return Object.entries(pads).reduce((all, [pad, net]) => assignPad(all.nets.some((n) => n.name === net) ? all : addNet(all, net), id, pad, net), added);
  }, design);
  return { ...placed, nets: placed.nets.filter((n) => placed.pads.some((p) => p.net === n.name)) };
}

function spots({ flat }: Tile): Vec2[] {
  const [mx, my] = [0, 1].map((k) => flat.reduce((sum, p) => sum + p[k]!, 0) / flat.length) as [number, number];
  const steps = Array.from({ length: 2 * REACH + 1 }, (_, i) => STEP * (i - REACH));
  const away = ([x, y]: Vec2): number => Math.hypot(x - mx, y - my);
  return steps.flatMap((x) => steps.map((y): Vec2 => [mx + x, my + y])).filter((p) => inPolygon(flat, p)).sort((a, b) => away(a) - away(b));
}
