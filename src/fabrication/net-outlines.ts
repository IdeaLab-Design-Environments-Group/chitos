import { offsetBy } from "../geometry/outline.js";
import type { ComponentPad, RoutedComponent, Vec2 } from "../schema/route-result.js";

/** Rounded bar centred at `centre`, `length` along `dir` */
export function stadium(centre: Vec2, dir: Vec2, length: number, width: number): Vec2[] {
  const r = width / 2;
  const half = Math.max(0, length / 2 - r);
  const steps = 8;
  return [1, -1].flatMap((end) => Array.from({ length: steps + 1 }, (_, i): Vec2 => {
    const a = -Math.PI / 2 + (Math.PI * i) / steps;
    const u = (half + Math.cos(a) * r) * end;
    return offsetBy(centre, dir, u, Math.sin(a) * r * end);
  }));
}

/** A rectangle about `centre`, reaching so far each way along `axis` and to its left */
function box(centre: Vec2, axis: Vec2, [x0, x1]: Vec2, [y0, y1]: Vec2): Vec2[] {
  return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => offsetBy(centre, axis, x!, y!));
}

const boxOf = (centre: Vec2, axis: Vec2, [length, width]: Vec2): Vec2[] => box(centre, axis, [-length / 2, length / 2], [-width / 2, width / 2]);

/** The room a part takes, pads included */
export const courtyard = ({ bodyCentre, axis, body }: RoutedComponent): Vec2[] => boxOf(bodyCentre, axis, body);

export const padOutline = ({ axis }: RoutedComponent, { pos, size }: ComponentPad): Vec2[] => boxOf(pos, axis, size);

/** Pads reaching this far into the middle of the courtyard are under the body */
const MIDDLE = 0.2;

/** The rigid body: the largest rectangle about the middle of the courtyard that is clear of the pads beside it */
export function bodyOutline(part: RoutedComponent): Vec2[] {
  const { bodyCentre, axis, body, pads } = part;
  const [w, h] = [body[0] / 2, body[1] / 2];
  // how far the body could reach towards +x, -x, +y and -y before it met each pad
  const reaches = pads.filter((pad) => pad.side === "top").map(({ pos, size }) => {
    const [dx, dy] = [pos[0] - bodyCentre[0], pos[1] - bodyCentre[1]];
    const x = dx * axis[0] + dy * axis[1];
    const y = dy * axis[0] - dx * axis[1];
    return { right: x - size[0] / 2, left: -x - size[0] / 2, up: y - size[1] / 2, down: -y - size[1] / 2 };
  });
  let best = { area: 0, outline: courtyard(part) };
  const cuts = (all: number[], full: number): number[] => [full, ...all.filter((v) => v >= MIDDLE * full && v < full)];
  for (const right of cuts(reaches.map((r) => r.right), w)) {
    for (const left of cuts(reaches.map((r) => r.left), w)) {
      const between = reaches.filter((r) => r.right < right && r.left < left);
      const up = Math.min(h, ...between.filter((r) => r.up > r.down).map((r) => r.up));
      const down = Math.min(h, ...between.filter((r) => r.up <= r.down).map((r) => r.down));
      const area = (right + left) * (up + down);
      if (Math.min(up, down) < MIDDLE * h || area <= best.area) continue;
      best = { area, outline: box(bodyCentre, axis, [-left, right], [-down, up]) };
    }
  }
  return best.outline;
}
