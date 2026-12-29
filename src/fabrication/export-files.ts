import type { Design } from "../schema/design.js";
import { serializeDesign } from "../design/design-io.js";
import { threadingGuideHtml } from "./export-guide.js";
import { cableListCsv, partsListCsv } from "./export-lists.js";
import { tilesStl } from "./export-solid.js";
import { drillSvg } from "./export-svg.js";
import type { NetScene } from "../design/net-scene.js";

export interface ExportSource {
  design: Design;
  scene: NetScene;
  /** The design changed after it was routed */
  stale?: boolean;
}

export interface ExportFile {
  filename: string;
  title: string;
  /** What is in it, in one line */
  about: string;
  type: string;
  /** Why it cannot be made yet */
  blocked?: string;
  content(): string | Uint8Array;
}

const LONGEST_STEM = 60;
/** Without it Excel misreads accented names */
const BYTE_ORDER_MARK = "\uFEFF";

/** A design's name without what file systems refuse */
export function fileStem(name: string): string {
  const words = name.normalize("NFC").match(/[\p{L}\p{N}_]+/gu) ?? [];
  return words.join("-").slice(0, LONGEST_STEM) || "design";
}

export function exportFiles(source: ExportSource): ExportFile[] {
  const { design, scene, stale } = source;
  const stem = fileStem(design.name);
  const routed = scene.result !== null;
  const lacking = (what: string): string => (routed ? "" : ` No ${what} until it is routed.`);
  const needsCables = routed ? {} : { blocked: "Route the design first." };
  return [
    {
      filename: `${stem}-tiles.svg`, title: "Tile and drill drawing", type: "image/svg+xml",
      about: `Outlines, holes and part positions in real mm, seen from the top.${lacking("holes or connectors")}`,
      content: () => drillSvg(source),
    },
    {
      filename: `${stem}-tiles.stl`, title: "Tiles to 3D print", type: "model/stl",
      about: `Every tile in mm, outer face down on the bed.${lacking("holes or connector blocks")}`,
      content: () => tilesStl(source),
    },
    {
      filename: `${stem}-parts.csv`, title: "Parts list", type: "text/csv",
      about: `What to buy, with the part ids.${lacking("connectors or cable")}`,
      content: () => BYTE_ORDER_MARK + partsListCsv(source),
    },
    {
      filename: `${stem}-cables.csv`, title: "Cable list", type: "text/csv", ...needsCables,
      about: "Each cable with its ends, its length to cut and its steps.",
      content: () => BYTE_ORDER_MARK + cableListCsv(source),
    },
    {
      filename: `${stem}-threading.html`, title: "Threading guide", type: "text/html", ...needsCables,
      about: "Numbered steps and a drawing for each cable, to print.",
      content: () => threadingGuideHtml(source),
    },
    {
      filename: `${stem}.fkld`, title: "Design", type: "application/json",
      about: "The pattern with its circuit as an FKLD file, to open here again or in any FOLD program.",
      content: () => serializeDesign(design, scene, stale ? null : scene.result),
    },
  ];
}
