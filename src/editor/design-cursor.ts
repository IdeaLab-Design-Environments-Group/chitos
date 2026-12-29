import type { Tile, Vec2 } from "../schema/route-result.js";
import { svgEl } from "../viewer/net-svg.js";

/** Screen pixels per arrow press, and with Shift */
const STEP = 8;
const BIG_STEP = 48;
/** Screen pixels */
const RADIUS = 7;

const MOVES: Readonly<Record<string, Vec2>> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };

/** A cross on the net that arrow keys move, for working without a pointer */
export class CanvasCursor {
  shown = false;
  private at: Vec2 | null = null;

  constructor(private readonly layer: SVGGElement) {}

  /** Handles an arrow key; false for any other */
  move(key: string, big: boolean, mmPerPixel: number): boolean {
    const direction = MOVES[key];
    if (!direction) return false;
    if (this.at && this.shown) {
      const step = (big ? BIG_STEP : STEP) * mmPerPixel;
      this.at = [this.at[0] + direction[0] * step, this.at[1] + direction[1] * step];
    }
    return true;
  }

  /** Shows it where it was last, or in the middle of the first tile. Kept beside the net at most. */
  show(faces: readonly Tile[], mmPerPixel: number): Vec2 {
    const { flat } = faces[0]!;
    const middle = ([0, 1] as const).map((k) => flat.reduce((sum, p) => sum + p[k], 0) / flat.length);
    const corners = faces.flatMap((f) => f.flat);
    const inside = ([0, 1] as const).map((k) => {
      const along = corners.map((p) => p[k]);
      return Math.min(Math.max(...along), Math.max(Math.min(...along), (this.at ?? middle)[k]!));
    });
    this.at = [inside[0]!, inside[1]!];
    this.shown = true;
    this.draw(mmPerPixel);
    return this.at;
  }

  hide(): void {
    this.shown = false;
    this.layer.replaceChildren();
  }

  draw(mmPerPixel: number): void {
    if (!this.shown || !this.at) return;
    const [x, y] = this.at;
    const r = RADIUS * mmPerPixel;
    this.layer.replaceChildren();
    svgEl("circle", { cx: x, cy: y, r, class: "canvas-cursor" }, this.layer);
    svgEl("path", { d: `M${x - 2 * r} ${y}H${x + 2 * r}M${x} ${y - 2 * r}V${y + 2 * r}`, class: "canvas-cursor" }, this.layer);
  }
}
