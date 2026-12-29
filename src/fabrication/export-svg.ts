import type { Design } from "../schema/design.js";
import { between, middleOf, offsetBy, sidesOf } from "../geometry/outline.js";
import { drillings, type Drilling } from "./export-drill.js";
import { LabelRoom, type LabelText, ROOMY } from "./export-labels.js";
import { type Attributes, circle, escapeMarkup, label, line, type Page, pageAround, polygon, round, tag } from "./export-markup.js";
import { type HousingFootprint, housingFootprints } from "./export-seats.js";
import { bodyOutline, courtyard, padOutline } from "./net-outlines.js";
import type { NetScene } from "../design/net-scene.js";
import type { Tile, Vec2 } from "../schema/route-result.js";

const MARGIN = 8;
const LINE = 0.15;
const SCALE_BAR = 50;
const NOTE_SIZE = 3;
const NOTE_STEP = 4.5;
const NOTE_WIDTH = 145;
const [TILE_TEXT, JOINT_TEXT, PART_TEXT, PAD_TEXT, HOUSING_TEXT, HOLE_TEXT] = [4, 1.8, 1.8, 1, 1.5, 1.3];
const DASH = "1.5 0.8";

/** Every layer that is drawn as lines, with what it says in the key */
const LAYERS = {
  tiles: { name: "Tile outlines", stroke: "#000000" },
  hinges: { name: "Hinges", stroke: "#0057d9" },
  seams: { name: "Seams", stroke: "#00a35c", dash: DASH },
  "cable-holes": { name: "Cable holes, drill", stroke: "#e00000", drill: "cable" },
  "tail-holes": { name: "Connector tail holes, drill", stroke: "#d400c8", drill: "tail" },
  parts: { name: "Part outlines", stroke: "#7a7a7a" },
  pads: { name: "Pads", stroke: "#e07b00" },
  housings: { name: "Connector housings, on the inner side", stroke: "#6b3fd4", dash: DASH },
} as const;

type Layer = (typeof LAYERS)[keyof typeof LAYERS];

const lineLook = ({ stroke, ...style }: Layer, width: number): Attributes =>
  ({ stroke, "stroke-width": width, ...("dash" in style && { "stroke-dasharray": style.dash }) });

function group(id: string, name: string, attributes: Attributes, content: readonly string[]): string {
  return tag("g", { id, "inkscape:groupmode": "layer", "inkscape:label": name, ...attributes }, `\n${content.join("\n")}\n`);
}

const slug = (text: string): string => text.replace(/[^\w.-]+/g, "-");
const sideOf = ({ flat }: Tile, k: number): [Vec2, Vec2] => sidesOf(flat)[k]!;

/** Tile outlines, holes, parts and connectors in true mm, one layer each, seen from the top side */
export function drillSvg({ design, scene }: { design: Pick<Design, "name">; scene: NetScene }): string {
  const { faces, joints, components, result } = scene;
  const layers = Object.entries(LAYERS) as [keyof typeof LAYERS, Layer][];
  const page = pageAround(faces.flatMap((f) => f.flat), MARGIN, (layers.length + 2.5) * NOTE_STEP, NOTE_WIDTH);
  const holes = drillings(scene);
  const housings = housingFootprints(scene);
  const holesOf = (kind: "cable" | "tail"): string[] =>
    holes.filter((h) => h.kind === kind).map((h) => circle(page, h.pos, h.diameter / 2, { id: slug(h.name) }));

  const drawn: Record<keyof typeof LAYERS, string[]> = {
    tiles: faces.map(({ plate }, i) => polygon(page, plate, { id: `tile-${i}` })),
    hinges: joints.filter((j) => j.hinge).map((j) => line(page, ...sideOf(faces[j.faceA]!, j.sideA))),
    seams: joints.filter((j) => !j.hinge).flatMap((j) =>
      [sideOf(faces[j.faceA]!, j.sideA), sideOf(faces[j.faceB]!, j.sideB)].map((side) => line(page, ...side))),
    "cable-holes": holesOf("cable"),
    "tail-holes": holesOf("tail"),
    parts: components.map((c) => tag("g", { id: slug(`part-${c.id}`) }, [
      polygon(page, bodyOutline(c)), ...(c.cell ? [circle(page, c.cell.pos, c.cell.radius)] : []),
    ].join(""))),
    pads: components.flatMap((c) => c.pads.map((pad) => {
      const id = { id: slug(`pad-${c.id}-${pad.name}`) };
      return pad.round ? circle(page, pad.pos, pad.size[0] / 2, id) : polygon(page, padOutline(c, pad), id);
    })),
    housings: housings.map(({ connector, half, outline }) =>
      polygon(page, outline, { id: slug(`${joints[connector.joint]!.name}-${half}`) })),
  };

  const names = nameEverything(scene, holes, housings);
  const written = (of: (name: Name) => boolean): string[] => names.filter(of).map((n) => label(page, n.text, n.at, n.size, n.dir));

  const groups = [
    ...layers.map(([id, layer]) => group(id, layer.name, { fill: "none", ...lineLook(layer, LINE) }, drawn[id])),
    group("labels", "Labels", { fill: "#000000", stroke: "none" }, written((n) => !n.hole)),
    group("hole-numbers", "Hole numbers", { fill: "#e00000", stroke: "none" }, written((n) => n.hole)),
    group("notes", "Notes", { fill: "#000000", stroke: "none" }, notes(page, design.name, holes, result !== null, layers.filter(([id]) => drawn[id].length > 0).map(([, layer]) => layer))),
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>\n${tag("svg", {
    xmlns: "http://www.w3.org/2000/svg", "xmlns:inkscape": "http://www.inkscape.org/namespaces/inkscape",
    width: `${page.width}mm`, height: `${page.height}mm`, viewBox: `0 0 ${page.width} ${page.height}`, "font-family": "Arial, Helvetica, sans-serif",
  }, `\n${groups.join("\n")}\n`)}\n`;
}

interface Name extends LabelText {
  at: Vec2;
  hole: boolean;
}

/** Everything written on the tiles, each name in the first free place near what it belongs to */
function nameEverything({ faces, joints, components }: NetScene, holes: readonly Drilling[], housings: readonly HousingFootprint[]): Name[] {
  const rooms = faces.map(({ plate }) => new LabelRoom(plate));
  for (const { face, pos, diameter } of holes) rooms[face]!.block([pos], diameter / 2);
  for (const part of components) rooms[part.face]!.block(courtyard(part));
  const near = (face: number, text: LabelText, spots: readonly Vec2[], hole = false): Name => ({ ...text, hole, at: rooms[face]!.place({ ...text, spots }) });

  const parts = components.flatMap((part): Name[] => {
    const { id, face, axis: dir, body: [length, width], bodyCentre, cell, pads } = part;
    const big = Math.min(length, width) >= ROOMY;
    const padNames = pads.map((pad): Name => {
      const size = Math.min(PAD_TEXT, 0.7 * Math.min(...pad.size));
      // the name of a pad under a cell would land on the part's own
      return { text: pad.name, size, dir, hole: false, at: big && pad.side === "bottom" ? offsetBy(pad.pos, dir, 0, -3 * PART_TEXT) : pad.pos };
    });
    if (big) return [...padNames, { text: id, size: 2 * PART_TEXT, dir, hole: false, at: cell?.pos ?? bodyCentre }];
    const [beside, beyond] = [width / 2 + PART_TEXT * 0.8, length / 2 + PART_TEXT * (0.4 + 0.3 * id.length)];
    const spots = [[0, beside], [0, -beside], [beyond, 0], [-beyond, 0]].map(([u, v]) => offsetBy(bodyCentre, dir, u!, v!));
    return [...padNames, near(face, { text: id, size: PART_TEXT, dir }, spots)];
  });
  const numbers = holes.filter((h) => h.kind === "cable").map(({ face, pos, name, diameter }): Name => {
    const text = name.replace("hole ", "");
    const reach = diameter / 2 + HOLE_TEXT * (0.4 + 0.3 * text.length);
    const spots = Array.from({ length: 8 }, (_, i): Vec2 => [pos[0] + reach * Math.cos((i * Math.PI) / 4), pos[1] + reach * Math.sin((i * Math.PI) / 4)]);
    return near(face, { text, size: HOLE_TEXT }, spots, true);
  });
  const housingNames = housings.map(({ connector, half, face, outline }): Name => {
    const { dir } = connector[half];
    const spots = [0, 0.3, -0.3].map((v) => offsetBy(middleOf(outline), dir, 0, v * connector.width));
    return near(face, { text: `${joints[connector.joint]!.name} ${half}`, size: HOUSING_TEXT, dir }, spots);
  });
  const jointNames = joints.flatMap((joint) => [[joint.faceA, joint.sideA], [joint.faceB, joint.sideB]].map(([face, side]): Name => {
    const [a, b] = sideOf(faces[face!]!, side!);
    const dir: Vec2 = [(b[0] - a[0]) / joint.length, (b[1] - a[1]) / joint.length];
    const inward = faces[face!]!.sides[side!]!.gap + JOINT_TEXT * 0.8;
    const spots = [0.5, 0.35, 0.65, 0.25, 0.75].map((t) => offsetBy(between(a, b, t), dir, 0, inward));
    return near(face!, { text: joint.name, size: JOINT_TEXT, dir }, spots);
  }));
  for (const { face, outline } of housings) rooms[face]!.block(outline);
  const tileNames = rooms.map((room, i): Name => {
    const text = { text: `tile ${i}`, size: TILE_TEXT };
    return { ...text, hole: false, at: room.placeAnywhere(text) };
  });
  return [...parts, ...numbers, ...housingNames, ...jointNames, ...tileNames];
}

/** What the drawing is, a key to its lines and a bar to check the printed size */
function notes(page: Page, name: string, holes: readonly Drilling[], routed: boolean, layers: readonly Layer[]): string[] {
  const sizes = (kind: Drilling["kind"]): string => {
    const drills = new Set(holes.filter((h) => h.kind === kind).map((h) => round(h.diameter)));
    return ` ${[...drills].join(" and ")} mm`;
  };
  const top = page.height - (Object.keys(LAYERS).length + 2) * NOTE_STEP - MARGIN / 2;
  const row = (i: number, text: string, x = MARGIN): string =>
    tag("text", { x, y: top + i * NOTE_STEP, "font-size": NOTE_SIZE }, escapeMarkup(text));
  return [
    row(0, `${name}. Seen from the top (outer) side, 1 unit = 1 mm.${routed ? "" : " Not routed yet, so without holes and connectors."}`),
    tag("line", { id: "scale-50mm", x1: MARGIN, x2: MARGIN + SCALE_BAR, y1: top + NOTE_STEP, y2: top + NOTE_STEP, stroke: "#000000", "stroke-width": 0.4 }),
    row(1.3, "This line is 50 mm long when printed at full size.", MARGIN + SCALE_BAR + 3),
    ...layers.flatMap((layer, i) => {
      const y = top + (i + 2) * NOTE_STEP + 1;
      return [
        tag("line", { x1: MARGIN, x2: MARGIN + 8, y1: y, y2: y, ...lineLook(layer, 0.4) }),
        tag("text", { x: MARGIN + 11, y: y + 1, "font-size": NOTE_SIZE }, escapeMarkup(layer.name + ("drill" in layer ? sizes(layer.drill) : ""))),
      ];
    }),
  ];
}
