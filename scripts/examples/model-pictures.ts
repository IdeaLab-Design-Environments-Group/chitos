import * as THREE from "three";
import type { PatternTile } from "../../src/schema/design.js";
import { sidesOf } from "../../src/geometry/outline.js";
import { printedTiles } from "../../src/fabrication/printed-tile.js";
import type { Tile, Vec2 } from "../../src/schema/route-result.js";
import { FLAT_CLOTH_COLOR, FLAT_TILE_COLOR, HINGE_COLOR, OPEN_COLOR, SEAM_COLOR } from "../../src/viewer/net-shapes.js";
import { stanceOf } from "../../src/viewer/solid-stance.js";

export interface Pictures {
  folded: string;
  flat: string;
}

const SIZE = 240;
const MARGIN = 24;
const LIT = [223, 230, 245];
const DARK = [127, 142, 168];
const EDGE = "#4b515b";
const LIGHT = new THREE.Vector3(0.4, 0.75, 0.55).normalize();

/** Places points, y up, in the middle of the picture as "x,y" */
function fitted(points: readonly Vec2[]): (p: Vec2) => string {
  const [xs, ys] = [points.map((p) => p[0]), points.map((p) => p[1])];
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const scale = (SIZE - 2 * MARGIN) / Math.max(x1 - x0, y1 - y0);
  return ([x, y]) => `${(SIZE / 2 + scale * (x - (x0 + x1) / 2)).toFixed(1)},${(SIZE / 2 - scale * (y - (y0 + y1) / 2)).toFixed(1)}`;
}

const svg = (shapes: readonly string[]): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SIZE} ${SIZE}" stroke-linecap="round" stroke-linejoin="round">\n${shapes.join("\n")}\n</svg>\n`;

/** The solid as the folded view first shows it */
function foldedPicture(tiles: readonly Tile[], pattern: readonly PatternTile[]): string {
  const stance = stanceOf(pattern);
  const right = new THREE.Vector3(0, 0, 1).cross(stance.from).normalize();
  const up = stance.from.clone().cross(right);
  const toView = (v: THREE.Vector3): THREE.Vector3 => new THREE.Vector3(v.dot(right), v.dot(up), v.dot(stance.from));
  const seen = tiles.map((tile) => {
    const outside = new THREE.Vector3(...tile.rotation.map((row) => row[2])).applyQuaternion(stance.turn);
    const corners = tile.folded.map((p) => toView(new THREE.Vector3(...p).applyQuaternion(stance.turn)));
    return { corners, normal: toView(outside), depth: corners.reduce((sum, p) => sum + p.z, 0) / corners.length };
  }).filter((f) => f.normal.z > 1e-3).sort((a, b) => a.depth - b.depth);
  const at = fitted(seen.flatMap((f) => f.corners.map((p): Vec2 => [p.x, p.y])));
  return svg(seen.map(({ corners, normal }) => {
    const t = Math.max(0, normal.dot(LIGHT));
    const color = `rgb(${LIT.map((lit, i) => Math.round(DARK[i]! + t * (lit - DARK[i]!))).join()})`;
    return `<polygon points="${corners.map((p) => at([p.x, p.y])).join(" ")}" fill="${color}" stroke="${EDGE}" stroke-width="1.6"/>`;
  }));
}

/** The net as the flat view shows it */
function flatPicture(tiles: readonly Tile[]): string {
  const at = fitted(tiles.flatMap((t) => t.flat));
  const looks = {
    seam: `class="seam" stroke="${SEAM_COLOR}" stroke-width="1.4" stroke-dasharray="4 3.2"`,
    boundary: `class="open" stroke="${OPEN_COLOR}" stroke-width="1.4"`,
    hinge: `class="hinge" stroke="${HINGE_COLOR}" stroke-width="1"`,
  };
  const lines = tiles.flatMap(({ id, flat, sides }) => sidesOf(flat).flatMap((side, k) => {
    const { kind, partnerFace } = sides[k]!;
    if (kind === "hinge" && partnerFace < id) return [];
    const [[x1, y1], [x2, y2]] = side.map((p) => at(p).split(",")) as [string[], string[]];
    return [`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" ${looks[kind]}/>`];
  }));
  const shape = (kind: string, outline: readonly Vec2[], fill: string): string => `<polygon class="${kind}" points="${outline.map(at).join(" ")}" fill="${fill}"/>`;
  const plates = printedTiles({ faces: tiles, joints: [], components: [], result: null, colors: {} });
  return svg([
    ...tiles.map((t) => shape("cloth", t.flat, FLAT_CLOTH_COLOR)),
    ...plates.map((plate) => shape("tile", plate, FLAT_TILE_COLOR)),
    ...lines,
  ]);
}

export const modelPictures = (tiles: readonly Tile[], pattern: readonly PatternTile[]): Pictures => ({ folded: foldedPicture(tiles, pattern), flat: flatPicture(tiles) });
