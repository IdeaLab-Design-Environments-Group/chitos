import type { Vec3 } from "../schema/route-result.js";
import { el } from "../ui/dom.js";

export interface ViewCubeHandlers {
  /** Look from this direction, z up, not of length 1 */
  look(from: Vec3): void;
  /** The cube is dragged by so many radians to the right and downwards */
  orbit(right: number, down: number): void;
  home(): void;
}

/** The faces with their normal, and what is to the right and up on them. The front looks along y, as models stand. */
const FACES: readonly { name: string; normal: Vec3; right: Vec3; up: Vec3 }[] = [
  { name: "Front", normal: [0, -1, 0], right: [1, 0, 0], up: [0, 0, 1] },
  { name: "Right", normal: [1, 0, 0], right: [0, 1, 0], up: [0, 0, 1] },
  { name: "Back", normal: [0, 1, 0], right: [-1, 0, 0], up: [0, 0, 1] },
  { name: "Left", normal: [-1, 0, 0], right: [0, -1, 0], up: [0, 0, 1] },
  { name: "Top", normal: [0, 0, 1], right: [1, 0, 0], up: [0, 1, 0] },
  { name: "Bottom", normal: [0, 0, -1], right: [1, 0, 0], up: [0, -1, 0] },
];
/** px, as in styles-net.css */
const HALF = 34;
/** px that the pointer may slip during a click */
const SLIP = 3;
/** Radians per px, so that the cube turns about as fast as the pointer on it */
const TURN = 1 / HALF / 1.4;

/** CSS has y pointing down */
const css = ([x, y, z]: Vec3): string => `${x.toFixed(5)},${(-y).toFixed(5)},${z.toFixed(5)},0`;
const negative = ([x, y, z]: Vec3): Vec3 => [-x, -y, -z];

/** A cube that shows from where the model is seen. A click on a face, edge or corner looks from there, a drag orbits. */
export class ViewCube {
  readonly element = el("div", "view-cube");
  private readonly cube = el("div", "view-cube-body");
  private readonly zones = new Map<string, HTMLElement[]>();

  constructor(private readonly on: ViewCubeHandlers) {
    const home = el("button", "view-cube-home") as HTMLButtonElement;
    home.type = "button";
    home.textContent = "⌂";
    home.title = "Home view";
    home.setAttribute("aria-label", "Home view");
    home.addEventListener("click", () => on.home());
    const scene = el("div", "view-cube-scene");
    this.cube.append(...FACES.map((face) => this.face(face)));
    scene.append(this.cube);
    this.element.append(home, scene);
    this.listenForDrag(scene);
    // the stage below would take these for its own
    for (const type of ["pointerdown", "dblclick"]) this.element.addEventListener(type, (e) => e.stopPropagation());
  }

  /** The camera's axes in the model's space; `back` points at the viewer */
  show(right: Vec3, up: Vec3, back: Vec3): void {
    const column = (k: 0 | 1 | 2): Vec3 => [right[k], up[k], back[k]];
    this.cube.setAttribute("style", `transform: matrix3d(${css(column(0))},${css(negative(column(1)))},${css(column(2))},0,0,0,1)`);
  }

  private face({ name, normal, right, up }: (typeof FACES)[number]): HTMLElement {
    const face = el("div", "view-cube-face");
    face.setAttribute("style", `transform: matrix3d(${css(right)},${css(negative(up))},${css(normal)},0,0,0,1) translateZ(${HALF}px)`);
    for (const y of [1, 0, -1]) for (const x of [-1, 0, 1]) {
      const from = normal.map((n, k) => n + x * right[k]! + y * up[k]! + 0) as unknown as Vec3;
      face.append(this.zone(from, x === 0 && y === 0 ? name : ""));
    }
    return face;
  }

  private zone(from: Vec3, name: string): HTMLElement {
    const zone = el("button", "view-cube-zone") as HTMLButtonElement;
    zone.type = "button";
    zone.textContent = name;
    if (name) zone.setAttribute("aria-label", `${name} view`);
    else {
      zone.tabIndex = -1;
      zone.setAttribute("aria-hidden", "true");
    }
    // an edge has a zone on two faces, a corner on three
    const same = this.zones.get(from.join()) ?? [];
    this.zones.set(from.join(), same);
    same.push(zone);
    zone.addEventListener("click", () => this.on.look(from));
    zone.addEventListener("pointerenter", () => same.forEach((z) => z.classList.add("is-hot")));
    zone.addEventListener("pointerleave", () => same.forEach((z) => z.classList.remove("is-hot")));
    return zone;
  }

  private listenForDrag(scene: HTMLElement): void {
    let last: { x: number; y: number } | null = null;
    let dragging = false;
    scene.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      last = { x: e.clientX, y: e.clientY };
      dragging = false;
    });
    scene.addEventListener("pointermove", (e) => {
      if (!last) return;
      const [dx, dy] = [e.clientX - last.x, e.clientY - last.y];
      if (!dragging && Math.hypot(dx, dy) <= SLIP) return;
      // capturing also keeps the click from the zone where the drag began
      if (!dragging) scene.setPointerCapture(e.pointerId);
      dragging = true;
      last = { x: e.clientX, y: e.clientY };
      this.on.orbit(dx * TURN, dy * TURN);
    });
    for (const type of ["pointerup", "pointercancel"]) scene.addEventListener(type, () => (last = null));
  }
}
