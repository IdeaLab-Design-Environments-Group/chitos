import { fitJointPins, routeBlocker } from "../design/design-checks.js";
import {
  addNet, addPart, assignPad, clearPad, DEFAULT_LONGEST_EDGE, DEFAULT_MAX_TILES, movePart, newDesign, recolourNet, removeNet, removePart, renameNet,
  rotatePart, setJointPins,
} from "../design/design-commands.js";
import { quickFill } from "../design/design-fill.js";
import { DESIGN_EXTENSIONS, type DraftStorage, loadDraft, type OpenedDesign, parseDesign, saveDraft, serializeDesign, withConnectors } from "../design/design-io.js";
import { turned, turnToFit } from "../design/design-placement.js";
import { type DesignState, type DesignStore, type Routing, shownRoute, type TiledDesign, type Tool } from "../design/design-store.js";
import type { Design, DesignPart, PolyMesh } from "../schema/design.js";
import { type Example, FIRST_EXAMPLE } from "../design/examples.js";
import { COIN_CELL_HOLDER } from "../parts/fab-library.js";
import { fitsOnTile } from "../design/placed-components.js";
import type { RouteResult } from "../schema/route-result.js";
import { importMesh } from "../mesh/mesh-import.js";
import { exportBaseName } from "../fabrication/export-base-name.js";
import { RouteStopped, type RouterClient } from "../engine/router-client.js";
import type { EditorHandlers } from "../editor/design-editor.js";
import { currentRoute } from "../ui/page.js";
import type { ModelHandlers } from "./model-panel.js";

const AUTOSAVE_MS = 400;

export interface DesignControllerDeps {
  store: DesignStore;
  client: RouterClient;
  storage: DraftStorage;
  /** Reads a file that comes with the app */
  fetchFile: (path: string) => Promise<Uint8Array>;
  saveFile: (name: string, content: string) => void;
  now: () => number;
}

/** What the screens ask for, done to the design in the store */
export class DesignController implements EditorHandlers, ModelHandlers {
  /** Newest opening; older ones that finish later are dropped */
  private latest = 0;
  private keepBest = false;
  private unsaved: ReturnType<typeof setTimeout> | null = null;
  private saved: readonly unknown[] = [];
  private autosaveFailed = false;

  constructor(private readonly deps: DesignControllerDeps) {
    deps.store.subscribe(({ current, routed }) => {
      if (current && (current.design !== this.saved[0] || routed !== this.saved[1]) && this.unsaved === null) {
        this.unsaved = setTimeout(() => this.saveDraftNow(), AUTOSAVE_MS);
      }
    });
  }

  /** The last draft, or the first example */
  async start(): Promise<void> {
    let draft: OpenedDesign | null = null;
    let damaged = false;
    try {
      draft = loadDraft(this.deps.storage);
    } catch {
      damaged = true;
    }
    if (draft) await this.open(async () => draft);
    else await this.openExample(FIRST_EXAMPLE);
    if (damaged && this.deps.store.getState().current) {
      this.deps.store.setStatus("The last draft could not be opened, so here is an example.");
    }
  }

  async openExample({ slug, title }: Example): Promise<void> {
    await this.open(async () => parseDesign(new TextDecoder().decode(await this.deps.fetchFile(`examples/${slug}.fkld`)), title));
  }

  async openFile(file: File): Promise<void> {
    const [, name, ext] = /^(.*?)(?:\.([^.]+))?$/.exec(file.name)!;
    await this.open(async () => {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (DESIGN_EXTENSIONS.includes(ext?.toLowerCase() ?? "")) return parseDesign(new TextDecoder().decode(bytes), name);
      return { name: name!, mesh: await importMesh(file.name, bytes) };
    });
  }

  private async open(read: () => Promise<OpenedDesign | { name: string; mesh: PolyMesh }>): Promise<void> {
    const { store, client } = this.deps;
    const mine = ++this.latest;
    const isLatest = (): boolean => mine === this.latest;
    store.update({ busy: "Opening the model" });
    try {
      const source = await read();
      if (!isLatest()) return;
      const { tiles, pattern } = await client.tiles("mesh" in source
        ? { mesh: source.mesh, longestEdge: DEFAULT_LONGEST_EDGE, maxTiles: DEFAULT_MAX_TILES }
        : { pattern: source.design.pattern });
      if (!isLatest()) return;
      const opened = "mesh" in source ? { design: newDesign(source.name, pattern), connectors: [], result: null } : source;
      const current = { design: fitJointPins(withConnectors(opened, tiles.joints), tiles.joints), tiles };
      store.open(current);
      if (opened.result) store.update({ routed: { ...current, result: opened.result, stoppedEarly: false } });
      store.setStatus(`Opened ${current.design.name}.`, "ok");
    } catch (err) {
      if (isLatest() && !(err instanceof RouteStopped)) store.setStatus(sentence(err), "bad");
    } finally {
      if (isLatest()) store.update({ busy: null });
    }
  }

  /** Applies a command. One that is refused only changes the status line. */
  edit(command: (design: Design) => Design, also: Partial<DesignState> = {}): boolean {
    const { store } = this.deps;
    const { current } = store.getState();
    if (!current) return false;
    try {
      const design = command(current.design);
      if (design !== current.design) store.commit({ ...current, design }, also);
      return true;
    } catch (err) {
      store.setStatus(sentence(err), "bad");
      return false;
    }
  }

  undo(): void {
    this.step(() => this.deps.store.undo(), "Undid");
  }

  redo(): void {
    this.step(() => this.deps.store.redo(), "Redid");
  }

  /** On the other pages a step that only changed the electronics would go unseen */
  private step(go: () => void, did: string): void {
    const { store } = this.deps;
    const before = store.getState().current;
    go();
    const { current } = store.getState();
    if (currentRoute() !== "electronics" && current !== before && current?.tiles === before?.tiles) store.setStatus(`${did} a change to the electronics.`);
  }

  setTool(tool: Tool | null): void {
    this.deps.store.update({ tool });
  }

  selectPart(part: string | null): void {
    this.deps.store.update({ part });
  }

  selectJoint(joint: number | null): void {
    this.deps.store.update({ joint });
  }

  /** What was said about the electronics stays there */
  closed(): void {
    this.deps.store.setStatus("");
  }

  placePart({ footprint, tile, pos, rot }: DesignPart): void {
    if (!this.edit((d) => addPart(d, { footprint, tile, pos, rot }))) return;
    this.deps.store.update({ part: this.deps.store.getState().current!.design.parts.at(-1)!.id });
  }

  /** Puts a part where this one is, turned as it is */
  movePart(there: DesignPart): void {
    this.edit((d) => {
      const { rot } = d.parts.find((p) => p.id === there.id)!;
      const moved = movePart(d, there.id, there.tile, there.pos);
      return there.rot === rot ? moved : rotatePart(moved, there.id, there.rot - rot);
    });
  }

  removePart(id: string): void {
    this.edit((d) => removePart(d, id));
  }

  removeAllParts(): void {
    this.edit((d) => ({ ...d, parts: [], pads: [] }));
  }

  /** Turns a part by an angle, or by the next multiple of it that fits */
  turnPart(id: string, degrees: number): void {
    this.turn(id, () => degrees, true);
  }

  setTurn(id: string, rot: number): void {
    if (Number.isFinite(rot)) this.turn(id, (part) => rot - part.rot, false);
  }

  private turn(id: string, by: (part: DesignPart) => number, orFurther: boolean): void {
    const { store } = this.deps;
    const { current } = store.getState();
    const part = current?.design.parts.find((p) => p.id === id);
    if (!current || !part) return;
    const { design, tiles: { faces } } = current;
    const there = turned(part, by(part));
    const check = fitsOnTile(design, faces, there);
    const fitting = check.ok ? there : orFurther ? turnToFit(design, faces, part, by(part)) : null;
    if (fitting) this.movePart(fitting);
    else store.setStatus(`${id} cannot be turned that way here${check.ok ? "" : `: ${check.reason}`}.`, "bad");
  }

  renameNet(from: string, to: string): boolean {
    const { tool } = this.deps.store.getState();
    const follows = tool?.kind === "wire" && tool.net === from;
    return this.edit((d) => (to.trim() === from ? d : renameNet(d, from, to)), follows ? { tool: { kind: "wire", net: to.trim() } } : {});
  }

  /** Adds a net and opens it, ready for its pads */
  addNet(): void {
    this.edit((d) => addNet(d));
    const net = this.deps.store.getState().current?.design.nets.at(-1);
    if (net) this.deps.store.update({ tool: { kind: "wire", net: net.name } });
  }

  recolourNet(name: string, color: string): void {
    this.edit((d) => recolourNet(d, name, color));
  }

  removeNet(name: string): void {
    this.edit((d) => removeNet(d, name));
  }

  setPins(joint: number, pins: number | null): void {
    this.edit((d) => setJointPins(d, joint, pins));
  }

  /** Null takes the pad off its net */
  setPad(part: string, pad: string, net: string | null): void {
    this.edit((d) => (net === null ? clearPad(d, part, pad) : assignPad(d, part, pad, net)));
  }

  /** Puts a pad on a net, or takes it off if it is on that one */
  togglePad(part: string, pad: string, net: string): void {
    const pads = this.deps.store.getState().current?.design.pads ?? [];
    this.setPad(part, pad, pads.some((p) => p.part === part && p.pad === pad && p.net === net) ? null : net);
  }

  fill(): void {
    const { store } = this.deps;
    const { current } = store.getState();
    if (!current) return;
    const { design, notes } = quickFill(current.design, current.tiles.faces);
    store.commit({ ...current, design });
    const cells = design.parts.filter((p) => p.footprint === COIN_CELL_HOLDER).length;
    const leds = design.parts.length - cells;
    const placed = `Placed ${leds} ${leds === 1 ? "LED" : "LEDs"}${cells > 0 ? " and a coin cell" : ""}`;
    store.setStatus(`${[placed, ...notes].join("; ")}.`, "ok");
  }

  async route(): Promise<void> {
    const { store, client, now } = this.deps;
    const { current, routing, busy } = store.getState();
    if (!current || routing || busy !== null || routeBlocker(current.design, current.tiles.faces) !== null) return;
    const job: Routing = { ...current, startedAt: now(), best: null };
    this.keepBest = false;
    store.update({ routing: job, routeError: null });
    const finish = (result: RouteResult, stoppedEarly: boolean): void =>
      store.update({ routing: null, routed: { ...current, result, stoppedEarly } });
    try {
      const onSolution = (best: RouteResult): void => store.update({ routing: { ...job, best } });
      finish(await client.route(current.design, { onSolution }), false);
    } catch (err) {
      if (!(err instanceof RouteStopped)) store.update({ routing: null, routeError: sentence(err) });
      else if (this.keepBest && err.best) finish(err.best, true);
      else store.update({ routing: null });
    }
  }

  /** Ends the routing, with the best result so far or with what there was before */
  stopRouting(keepBest: boolean): void {
    this.keepBest = keepBest;
    this.deps.client.cancel();
  }

  /** With its routing, unless that is out of date */
  save(): void {
    const state = this.deps.store.getState();
    if (!state.current) return;
    const { design, tiles } = state.current;
    const route = shownRoute(state);
    this.deps.saveFile(`${exportBaseName(design.name, "design")}.fkld`, serializeDesign(design, tiles, route?.outOfDate ? null : route?.result));
  }

  saveDraftNow(): void {
    if (this.unsaved === null) return;
    clearTimeout(this.unsaved);
    this.unsaved = null;
    const state = this.deps.store.getState();
    const { current, routed } = state;
    if (!current) return;
    this.saved = [current.design, routed];
    const route = shownRoute({ ...state, routing: null });
    try {
      saveDraft(this.deps.storage, current.design, current.tiles, route?.outOfDate ? null : route?.result);
      this.autosaveFailed = false;
    } catch (err) {
      if (!this.autosaveFailed) this.deps.store.setStatus(sentence(err), "bad");
      this.autosaveFailed = true;
    }
  }
}

/** An error as a sentence for the status line */
function sentence(err: unknown): string {
  const text = (err instanceof Error ? err.message : String(err)).trim();
  // a file name or a part's id stays as it is
  const start = /^[a-z]+[ ,:]/.test(text) ? text.charAt(0).toUpperCase() + text.slice(1) : text;
  return /[.!?)]$/.test(start) ? start : `${start}.`;
}
