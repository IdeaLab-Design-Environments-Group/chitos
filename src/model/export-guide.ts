import { cableSizes } from "./cable-geometry.js";
import type { Design } from "./design.js";
import { drillings } from "./export-drill.js";
import { LabelRoom } from "./export-labels.js";
import { cutLength, END_ALLOWANCE } from "./export-lists.js";
import { circle, escapeMarkup, label, line, type Page, pageAround, polygon, tag } from "./export-markup.js";
import { bodyOutline, courtyard, insetPolygon, padOutline, sideGaps } from "./net-outlines.js";
import type { NetScene } from "./net-scene.js";
import type { NetThreading, RoutedComponent, ThreadCable, Vec2 } from "./route-result.js";
import { cableTitle, stepText } from "./threading-steps.js";

const NAME_SIZE = 3.2;
const NO_COLOR = "#555555";
const HOLE_COLOR = "#c62828";
const PIN_COLOR = "#d4a72c";
/** Shorter side of a part whose name fits on it */
const ROOMY = 6;

const STYLE = `
@page { size: A4; margin: 12mm; }
* { box-sizing: border-box; }
body { font: 10.5pt/1.4 Arial, Helvetica, sans-serif; color: #1f2328; max-width: 186mm; margin: 0 auto; padding: 6mm 0; print-color-adjust: exact; -webkit-print-color-adjust: exact; }
h1 { font-size: 18pt; margin: 0 0 2mm; }
h2 { font-size: 15pt; margin: 0 0 1mm; display: flex; align-items: center; gap: 2.5mm; break-after: avoid; }
h2 svg { width: 5mm; height: 5mm; }
h3 { font-size: 11pt; margin: 0 0 1mm; }
p { margin: 0 0 2mm; }
.warning { border: 0.5mm solid #c62828; padding: 2mm 3mm; }
section { margin-top: 7mm; }
section + section { break-before: page; }
.overview { display: block; width: 90mm; max-height: 85mm; margin: 2mm auto 4mm; }
article { display: flex; gap: 6mm; align-items: flex-start; border-top: 0.25mm solid #c9ced6; padding: 3mm 0; break-inside: avoid; }
article > div { flex: 1; min-width: 0; }
article svg { flex: 0 0 54mm; width: 54mm; max-height: 54mm; }
.cut { color: #50596a; }
ol { margin: 0; padding-left: 6mm; }
@media print { body { padding: 0; } }
`;

const middle = (a: Vec2, b: Vec2): Vec2 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

/** The straight stretches of a cable */
function runsOf({ steps }: ThreadCable): { a: Vec2; b: Vec2; under: boolean }[] {
  return steps.flatMap((step, i) => (step.action === "lay" && i > 0
    ? [{ a: steps[i - 1]!.at.pos, b: step.at.pos, under: step.side === "bottom" }] : []));
}

function drawRuns(page: Page, cable: ThreadCable, color: string, width: number): string[] {
  // underneath first, as it is seen
  return runsOf(cable).map(({ a, b, under }) => line(page, a, b, {
    class: "run", stroke: color, "stroke-width": under ? width * 0.7 : width, ...(under ? { "stroke-dasharray": "2 1.4" } : { "stroke-linecap": "round" }),
  }));
}

function drawPart(page: Page, part: RoutedComponent): string[] {
  const pads = part.pads.map((pad) => {
    const look = { fill: "#ffd591", stroke: "none" };
    return pad.round ? circle(page, pad.pos, pad.size[0] / 2, look) : polygon(page, padOutline(part, pad), look);
  });
  return [...pads, polygon(page, bodyOutline(part), { fill: "#e2e5ea", "fill-opacity": 0.7, stroke: "#8b93a1", "stroke-width": 0.2 })];
}

const plateOf = ({ faces, joints }: NetScene, i: number): Vec2[] => insetPolygon(faces[i]!.flat, sideGaps(faces[i]!, joints));

function drawTile(page: Page, scene: NetScene, i: number): string[] {
  return [
    polygon(page, plateOf(scene, i), { class: "tile", fill: "#f6f7f9", stroke: "#8b93a1", "stroke-width": 0.3 }),
    ...scene.components.filter((c) => c.face === i).flatMap((c) => drawPart(page, c)),
  ];
}

function drawing(page: Page, content: readonly string[], className: string): string {
  return tag("svg", { class: className, viewBox: `0 0 ${page.width} ${page.height}`, xmlns: "http://www.w3.org/2000/svg" }, content.join(""));
}

/** One cable on its tile, with the holes it goes through */
function cableDrawing(scene: NetScene, cable: ThreadCable, color: string): string {
  const face = cable.steps[0]!.at.face;
  const { wireRadius } = cableSizes(scene.result!.params);
  const page = pageAround(scene.faces[face]!.flat, 1);
  const room = new LabelRoom(plateOf(scene, face));
  const parts = scene.components.filter((c) => c.face === face);
  const holes = drillings(scene).filter((h) => h.face === face);
  const used = holes.filter((h) => cable.steps.some(({ at }) => Math.hypot(h.pos[0] - at.pos[0], h.pos[1] - at.pos[1]) < 1e-3));
  for (const part of parts) room.block(courtyard(part));
  for (const { pos, diameter } of holes) room.block([pos], diameter / 2);
  for (const { a, b } of runsOf(cable)) room.block([a, b], wireRadius);

  const white = { stroke: "#ffffff", "stroke-width": 0.7, "stroke-linejoin": "round", "paint-order": "stroke" };
  // further out along the way the name reads, by half its length
  const around = ([x, y]: Vec2, reach: number, text: string): Vec2[] => Array.from({ length: 12 }, (_, k): Vec2 => {
    const [cos, sin] = [Math.cos((k * Math.PI) / 6), Math.sin((k * Math.PI) / 6)];
    return [x + (reach + 0.3 * NAME_SIZE * text.length) * cos, y + (reach + 0.5 * NAME_SIZE) * sin];
  });
  const names = [
    ...used.map(({ kind, name, pos, diameter }) => {
      // the number alone for a hole, as in the steps; a pin with its joint
      const text = name.replace(/^hole | \(.*\)$/g, "");
      return { text, spots: around(pos, Math.max(diameter / 2, 2 * wireRadius) + 0.6, text), fill: kind === "cable" ? HOLE_COLOR : "#1f2328" };
    }),
    ...parts.map((part) => ({
      text: part.id, fill: "#1f2328",
      spots: Math.min(...part.body) >= ROOMY ? [part.cell?.pos ?? part.bodyCentre] : around(part.bodyCentre, Math.max(...part.body) / 2 + 0.6, part.id),
    })),
  ].map(({ text, spots, fill }) => label(page, text, room.place({ text, size: NAME_SIZE, spots }), NAME_SIZE, [1, 0], { fill, "font-weight": "bold", ...white }));
  const [start] = cable.steps;
  return drawing(page, [
    ...drawTile(page, scene, face),
    ...holes.map((h) => circle(page, h.pos, h.diameter / 2, { fill: h.kind === "tail" ? PIN_COLOR : "#ffffff", stroke: used.includes(h) ? HOLE_COLOR : "#c3c8d1", "stroke-width": 0.3 })),
    ...drawRuns(page, cable, color, 2 * wireRadius),
    // a ring marks the end to start from
    circle(page, start!.at.pos, 2 * wireRadius, { class: "start", fill: "none", stroke: "#1f2328", "stroke-width": 0.5 }),
    ...names,
  ], "cable");
}

/** The whole net with one net's cables on it, numbered as below */
function overviewDrawing(scene: NetScene, cables: readonly ThreadCable[], color: string): string {
  const page = pageAround(scene.faces.flatMap((f) => f.flat), 2);
  const size = Math.max(NAME_SIZE, Math.max(page.width, page.height) / 45);
  const rooms = scene.faces.map((_, i) => new LabelRoom(plateOf(scene, i)));
  for (const cable of cables) for (const { a, b } of runsOf(cable)) rooms[cable.steps[0]!.at.face]!.block([a, b], 0.8);
  const numbers = cables.flatMap((cable, i) => {
    const [longest] = runsOf(cable).map(({ a, b }) => ({ a, b, length: Math.hypot(b[0] - a[0], b[1] - a[1]) })).sort((p, q) => q.length - p.length);
    if (!longest) return [];
    const { a, b, length } = longest;
    const [x, y] = middle(a, b);
    const across: Vec2 = [-(b[1] - a[1]) / (length || 1), (b[0] - a[0]) / (length || 1)];
    const spots = [1, -1, 1.7, -1.7].map((s): Vec2 => [x + across[0] * s * size, y + across[1] * s * size]);
    const text = String(i + 1);
    return label(page, text, rooms[cable.steps[0]!.at.face]!.place({ text, size, spots }), size, [1, 0], { "font-weight": "bold" });
  });
  return drawing(page, [
    ...scene.faces.flatMap((_, i) => drawTile(page, scene, i)),
    ...cables.flatMap((c) => drawRuns(page, c, color, 2 * cableSizes(scene.result!.params).wireRadius)),
    ...numbers,
  ], "overview");
}

function netSection(scene: NetScene, { net, cables: all }: NetThreading): string {
  const color = scene.colors[net] ?? NO_COLOR;
  const cables = all.filter((c) => c.steps.length > 1);
  const lengths = cables.map((c) => cutLength(c, scene.result!.params));
  const swatch = tag("svg", { viewBox: "0 0 10 10", xmlns: "http://www.w3.org/2000/svg" }, tag("rect", { width: 10, height: 10, rx: 2, fill: color }));
  const cards = cables.map((cable, i) => tag("article", {}, [
    tag("div", {}, [
      tag("h3", {}, escapeMarkup(`${i + 1}. ${cableTitle(cable)}`)),
      tag("p", { class: "cut" }, `Cut ${lengths[i]} mm`),
      tag("ol", {}, cable.steps.map((s) => tag("li", {}, escapeMarkup(stepText(s)))).join("")),
    ].join("")),
    cableDrawing(scene, cable, color),
  ].join("")));
  return tag("section", {}, [
    tag("h2", {}, `${swatch}${escapeMarkup(net)}`),
    tag("p", {}, `${cables.length} ${cables.length === 1 ? "cable" : "cables"}, ${lengths.reduce((a, b) => a + b, 0)} mm to cut.`),
    ...(cables.length > 0 ? [overviewDrawing(scene, cables, color)] : []),
    ...cards,
  ].join("\n"));
}

/** Every cable's steps with a drawing, as one page to print */
export function threadingGuideHtml({ design, scene }: { design: Pick<Design, "name">; scene: NetScene }): string {
  const { result } = scene;
  const intro = result ? [
    "Each drawing shows a tile from its top (outer) side. A solid line lies on top of the tile, a dashed line underneath. The ring marks the end to start from, red numbers are holes, gold dots connector pins.",
    `Cut each cable to the length given. It has ${END_ALLOWANCE} mm extra at each end to strip, solder and trim.`,
  ] : ["This design is not routed yet, so there is nothing to thread."];
  const problems = result && !result.verification.ok ? [...result.verification.shorts, ...result.verification.messages] : [];
  const warning = result && !result.verification.ok
    ? [tag("p", { class: "warning" }, escapeMarkup(["This routing did not pass its check, so the object will not work as it is.", ...problems].join(" ")))] : [];
  const title = escapeMarkup(`${design.name}: threading guide`);
  const body = [
    tag("h1", {}, title), ...warning, ...intro.map((text) => tag("p", {}, escapeMarkup(text))), ...(result?.threading ?? []).map((t) => netSection(scene, t)),
  ];
  const head = `<meta charset="utf-8"/><meta name="viewport" content="width=device-width, initial-scale=1"/><title>${title}</title><style>${STYLE}</style>`;
  return `<!doctype html>\n<html lang="en"><head>${head}</head>\n<body>\n${body.join("\n")}\n</body></html>\n`;
}
