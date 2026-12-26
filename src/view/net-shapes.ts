/** Colours shared by the flat, folded and threading views */
export const TILE_COLOR = "#dfe3e8";
export const CLOTH_COLOR = "#5a5048";
/** Tiles and the cloth between them in flat drawings, as in kiri's 3D-printed view */
export const FLAT_TILE_COLOR = "#b3b8c1";
export const FLAT_CLOTH_COLOR = "#e4e8ee";
export const HINGE_COLOR = "#b08d57";
export const SEAM_COLOR = "#8a8f98";
export const OPEN_COLOR = "#30343a";
export const HOLE_COLOR = "#30343a";
export const PAD_COLOR = "#ffa50a";
export const BODY_COLOR = "#4b515b";
export const CELL_COLOR = "#b8bcc2";
export const HOUSING_COLOR = "#1d1f23";
export const FEMALE_COLOR = "#4a4e56";
export const GOLD_COLOR = "#d4a72c";
export const MAGNET_COLOR = "#c9ccd1";
const NO_NET_COLOR = "#9aa0a6";

export function netColor(colors: Readonly<Record<string, string>>, net: string | null): string {
  return (net !== null && colors[net]) || NO_NET_COLOR;
}
