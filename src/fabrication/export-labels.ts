import { offsetBy, signedDistance } from "../geometry/outline.js";
import type { Vec2 } from "../schema/route-result.js";

export interface LabelText {
  text: string;
  size: number;
  /** The way it reads, along x when left out */
  dir?: Vec2;
}

/** Shorter side of a part whose name fits on it */
export const ROOMY = 6;

/** Average letter over the font size */
const LETTER = 0.58;
const CLEAR = 0.3;
const GRID_STEPS = 30;

/** Finds places on one tile for names, clear of what is on it and of each other */
export class LabelRoom {
  private readonly taken: { outline: readonly Vec2[]; radius: number }[] = [];

  constructor(private readonly plate: readonly Vec2[]) {}

  /** Keeps names off a point, a line or an area, and `radius` round it */
  block(outline: readonly Vec2[], radius = 0): void {
    this.taken.push({ outline, radius });
  }

  /** The first free spot, or else the least crowded one */
  place(label: LabelText & { spots: readonly Vec2[] }): Vec2 {
    const spot = this.roomiest(label, label.spots, CLEAR);
    this.block(this.row(label, spot), label.size / 2);
    return spot;
  }

  placeAnywhere(label: LabelText): Vec2 {
    const range = (k: 0 | 1): number[] => {
      const all = this.plate.map((p) => p[k]);
      const [low, high] = [Math.min(...all), Math.max(...all)];
      return Array.from({ length: GRID_STEPS }, (_, i) => low + ((i + 0.5) / GRID_STEPS) * (high - low));
    };
    const ys = range(1);
    return this.place({ ...label, spots: [this.roomiest(label, range(0).flatMap((x) => ys.map((y): Vec2 => [x, y])))] });
  }

  /** The first spot with `enough` room, or else the first with the most */
  private roomiest(label: LabelText, spots: readonly Vec2[], enough = Infinity): Vec2 {
    let best = spots[0]!;
    let most = -Infinity;
    for (const spot of spots) {
      const room = this.room(label, spot, most);
      if (room > most) [best, most] = [spot, room];
      if (room >= enough) break;
    }
    return best;
  }

  /** Points along the middle of the text */
  private row({ text, size, dir = [1, 0] }: LabelText, spot: Vec2): Vec2[] {
    const half = Math.max(0, (text.length * LETTER * size - size) / 2);
    return [-1, -0.5, 0, 0.5, 1].map((s) => offsetBy(spot, dir, s * half, 0));
  }

  /** Free space round the text. Stops measuring once it is not over `most`. */
  private room(label: LabelText, spot: Vec2, most: number): number {
    const points = this.row(label, spot);
    let least = Infinity;
    const narrow = (outline: readonly Vec2[], radius: number, sign: 1 | -1): boolean => {
      for (const p of points) least = Math.min(least, sign * signedDistance(p, outline) - radius - label.size / 2);
      return least <= most;
    };
    if (!narrow(this.plate, 0, -1)) this.taken.some(({ outline, radius }) => narrow(outline, radius, 1));
    return least;
  }
}
