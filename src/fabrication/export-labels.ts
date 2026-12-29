import { inPolygon } from "../geometry/polygon.js";
import type { Vec2 } from "../schema/route-result.js";

export interface LabelText {
  text: string;
  size: number;
  /** The way it reads, along x when left out */
  dir?: Vec2;
}

/** Average letter over the font size */
const LETTER = 0.58;
const CLEAR = 0.3;
const GRID_STEPS = 30;

function distance(p: Vec2, outline: readonly Vec2[]): number {
  return Math.min(...outline.map((a, i) => {
    const b = outline[(i + 1) % outline.length]!;
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const t = Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
  }));
}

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
    const rooms = label.spots.map((spot) => this.room(label, spot));
    const free = rooms.findIndex((room) => room >= CLEAR);
    const spot = label.spots[free >= 0 ? free : rooms.indexOf(Math.max(...rooms))]!;
    this.block(this.row(label, spot), label.size / 2);
    return spot;
  }

  placeAnywhere(label: LabelText): Vec2 {
    const range = (k: 0 | 1): number[] => {
      const [low, high] = [Math.min(...this.plate.map((p) => p[k])), Math.max(...this.plate.map((p) => p[k]))];
      return Array.from({ length: GRID_STEPS }, (_, i) => low + ((i + 0.5) / GRID_STEPS) * (high - low));
    };
    const spots = range(0).flatMap((x) => range(1).map((y): Vec2 => [x, y]));
    const rooms = spots.map((spot) => this.room(label, spot));
    return this.place({ ...label, spots: [spots[rooms.indexOf(Math.max(...rooms))]!] });
  }

  /** Points along the middle of the text */
  private row({ text, size, dir = [1, 0] }: LabelText, [x, y]: Vec2): Vec2[] {
    const half = Math.max(0, (text.length * LETTER * size - size) / 2);
    return [-1, -0.5, 0, 0.5, 1].map((s) => [x + s * half * dir[0], y + s * half * dir[1]]);
  }

  private room(label: LabelText, spot: Vec2): number {
    const gaps = this.row(label, spot).flatMap((p) => {
      const edge = distance(p, this.plate);
      return [
        inPolygon(this.plate, p) ? edge : -edge,
        ...this.taken.map(({ outline, radius }) =>
          (outline.length > 2 && inPolygon(outline, p) ? -1 : 1) * distance(p, outline) - radius),
      ];
    });
    return Math.min(...gaps) - label.size / 2;
  }
}
