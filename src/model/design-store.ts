import { autoPins } from "./design-checks.js";
import type { Design } from "./design.js";
import type { NetScene } from "./net-scene.js";
import { placeComponents } from "./placed-components.js";
import type { RouteResult, TileSet } from "./route-result.js";

export type StatusKind = "" | "ok" | "bad";

export interface Status {
  msg: string;
  kind: StatusKind;
}

/** A design and the tiles made from its mesh and size */
export interface TiledDesign {
  design: Design;
  tiles: TileSet;
}

/** A result and the design it was made for */
export interface Routed extends TiledDesign {
  result: RouteResult;
  stoppedEarly: boolean;
}

export interface Routing extends TiledDesign {
  /** ms, as Date.now() */
  startedAt: number;
  best: RouteResult | null;
}

/** What the next click on the tiles does. Without a tool it selects. */
export type Tool =
  | { kind: "place"; footprint: string; rot: number }
  | { kind: "move"; part: string; rot: number }
  | { kind: "wire"; net: string };

export interface DesignState {
  current: TiledDesign | null;
  canUndo: boolean;
  canRedo: boolean;
  /** What the page is waiting for, such as "Making the tiles" */
  busy: string | null;
  status: Status;
  routing: Routing | null;
  routed: Routed | null;
  routeError: string | null;
  /** Selected joint, an index into the tiles' joints */
  joint: number | null;
  /** Selected part's id */
  part: string | null;
  tool: Tool | null;
}

export type StateListener = (state: Readonly<DesignState>) => void;

export class DesignStore {
  private state: DesignState = {
    current: null,
    canUndo: false,
    canRedo: false,
    busy: null,
    status: { msg: "", kind: "" },
    routing: null,
    routed: null,
    routeError: null,
    joint: null,
    part: null,
    tool: null,
  };
  private readonly listeners = new Set<StateListener>();
  private past: TiledDesign[] = [];
  private future: TiledDesign[] = [];

  getState(): Readonly<DesignState> {
    return this.state;
  }

  update(partial: Partial<DesignState>): void {
    this.state = { ...this.state, ...partial };
    for (const listener of this.listeners) listener(this.state);
  }

  setStatus(msg: string, kind: StatusKind = ""): void {
    this.update({ status: { msg, kind } });
  }

  /** Subscribe and receive the current state immediately; returns an unsubscribe. */
  subscribe(listener: StateListener): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => this.listeners.delete(listener);
  }

  /** Another design. Undo brings the last one back. */
  open(next: TiledDesign): void {
    this.commit(next, { routeError: null, joint: null, part: null, tool: null });
  }

  /** An edit of the current design, which undo takes back */
  commit(next: TiledDesign, also: Partial<DesignState> = {}): void {
    if (this.state.current) this.past.push(this.state.current);
    this.future = [];
    this.show(next, also);
  }

  undo(): void {
    this.step(this.past, this.future);
  }

  redo(): void {
    this.step(this.future, this.past);
  }

  private step(from: TiledDesign[], to: TiledDesign[]): void {
    const next = from.pop();
    if (!next) return;
    if (this.state.current) to.push(this.state.current);
    this.show(next);
  }

  private show(next: TiledDesign, also: Partial<DesignState> = {}): void {
    const { part, joint, tool } = this.state;
    const hasPart = (id: string | null): boolean => next.design.parts.some((p) => p.id === id);
    const gone = tool?.kind === "wire" ? !next.design.nets.some((n) => n.name === tool.net) : tool?.kind === "move" && !hasPart(tool.part);
    this.update({
      current: next,
      canUndo: this.past.length > 0,
      canRedo: this.future.length > 0,
      // it was about the design as it was before
      status: { msg: "", kind: "" },
      part: hasPart(part) ? part : null,
      joint: joint !== null && joint < next.tiles.joints.length ? joint : null,
      tool: gone ? null : tool,
      ...also,
    });
  }
}

export interface ShownRoute {
  result: RouteResult;
  /** The parts, their nets or the pins were changed since */
  outOfDate: boolean;
}

/** The routing that belongs on the current tiles: the best so far while one is running, else the last one */
export function shownRoute({ current, routing, routed }: DesignState): ShownRoute | null {
  if (!current) return null;
  const made = [
    ...(routing?.best ? [{ ...routing, result: routing.best }] : []),
    ...(routed ? [routed] : []),
  ].find((r) => r.tiles === current.tiles);
  return made ? { result: made.result, outOfDate: circuitKey(made) !== circuitKey(current) } : null;
}

/** Everything about a design that changes how it is routed on given tiles */
function circuitKey({ design, tiles }: TiledDesign): string {
  const { parts, pads, jointPins } = design;
  const wired = pads.map((p) => JSON.stringify([p.part, p.pad, p.net])).sort();
  return JSON.stringify([parts, wired, tiles.joints.map((joint, i) => jointPins[i] ?? autoPins(design, joint))]);
}

const coloursOf = ({ nets }: Design): Record<string, string> => Object.fromEntries(nets.map((n) => [n.name, n.color]));

/** The current design with the routing shown on it */
export function sceneOf(state: DesignState): NetScene | null {
  const { current } = state;
  if (!current) return null;
  const { faces, joints } = current.tiles;
  return { faces, joints, components: placeComponents(current.design), result: shownRoute(state)?.result ?? null, colors: coloursOf(current.design) };
}

/** The tiles alone, without anything electrical */
export const shapeScene = ({ faces, joints }: TileSet): NetScene => ({ faces, joints, components: [], result: null, colors: {} });

/** As sceneOf, with the parts where they were when the finished routing was made */
export function threadingScene(state: DesignState): NetScene | null {
  const { current, routed } = state;
  if (!current) return null;
  const { faces, joints } = current.tiles;
  const made = routed?.tiles === current.tiles ? routed : null;
  return {
    faces, joints,
    components: placeComponents(made?.design ?? current.design),
    result: made?.result ?? null,
    colors: { ...(made && coloursOf(made.design)), ...coloursOf(current.design) },
  };
}
