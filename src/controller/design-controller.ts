import { fitJointPins, partProblems, routeBlocker } from "../model/design-checks.js";
import {
  addNet, addPart, assignPad, clearPad, movePart, newDesign, refitParts, removePart, renameNet, rotatePart, setLongestEdge, setMaxTiles, withPattern,
} from "../model/design-commands.js";
import { quickFill } from "../model/design-fill.js";
import { type DraftStorage, loadDraft, parseDesign, saveDraft, serializeDesign } from "../model/design-io.js";
import { turned, turnToFit } from "../model/design-placement.js";
import type { DesignState, DesignStore, Routing, TiledDesign } from "../model/design-store.js";
import type { Design, DesignPart } from "../model/design.js";
import { type ExampleMesh, FIRST_EXAMPLE } from "../model/example-meshes.js";
import { COIN_CELL_HOLDER } from "../model/fab-library.js";
import { fitsOnTile } from "../model/placed-components.js";
import type { RouteResult } from "../model/route-result.js";
import { importMesh } from "../pipeline/mesh-import.js";
import { exportBaseName } from "../services/export-base-name.js";
import { RouteStopped, type RouterClient } from "../services/router-client.js";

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

export class DesignController {
  /** Newest opening or resizing; older ones that finish later are dropped */
  private latest = 0;
  /** Sizes asked for since the tiles were last made, so that a newer one does not undo an older one still being made */
  private resizes: readonly ((design: Design) => Design)[] = [];
  private keepBest = false;
  private unsaved: ReturnType<typeof setTimeout> | null = null;
  private saved: Design | null = null;
  private autosaveFailed = false;

  constructor(private readonly deps: DesignControllerDeps) {
    deps.store.subscribe(({ current }) => {
      if (current && current.design !== this.saved && this.unsaved === null) {
        this.unsaved = setTimeout(() => this.saveDraftNow(), AUTOSAVE_MS);
      }
    });
  }

  /** The last draft, or the first example */
  async start(): Promise<void> {
    let draft: Design | null = null;
    let damaged = false;
    try {
      draft = loadDraft(this.deps.storage);
    } catch {
      damaged = true;
    }
    if (draft) await this.open(async () => draft, { saved: true });
    else await this.openExample(FIRST_EXAMPLE);
    if (damaged && this.deps.store.getState().current) {
      this.deps.store.setStatus("The last draft could not be opened, so here is an example.");
    }
  }

  async openExample({ title, file, maxTiles }: ExampleMesh): Promise<void> {
    await this.open(async () => {
      const design = newDesign(title, await importMesh(file, await this.deps.fetchFile(`examples/${file}`)));
      return maxTiles === undefined ? design : { ...design, maxTiles };
    }, { filled: maxTiles === undefined });
  }

  async openFile(file: File): Promise<void> {
    const saved = /\.json$/i.test(file.name);
    await this.open(async () => {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (saved) return parseDesign(new TextDecoder().decode(bytes));
      return newDesign(file.name.replace(/\.[^.]+$/, ""), await importMesh(file.name, bytes));
    }, { saved });
  }

  private async open(read: () => Promise<Design>, { filled = false, saved = false } = {}): Promise<void> {
    const { store, client } = this.deps;
    this.resizes = [];
    await this.work("Opening the model", async (isLatest) => {
      const design = await read();
      if (!isLatest()) return;
      const tiles = await client.tiles(design);
      if (!isLatest()) return;
      const fitting = withPattern(fitJointPins(design, tiles.joints), tiles);
      store.open({ design: filled ? quickFill(fitting, tiles.faces).design : fitting, tiles });
      if (saved && !design.pattern && design.parts.length > 0) {
        store.setStatus(`${design.name} was saved without its tiles, so they were made again. Check where its parts are.`, "bad");
      } else store.setStatus(`Opened ${design.name}.`, "ok");
    });
  }

  async setLongestEdge(mm: number): Promise<void> {
    await this.retile((design) => setLongestEdge(design, mm));
  }

  async setMaxTiles(count: number): Promise<void> {
    await this.retile((design) => setMaxTiles(design, count));
  }

  private async retile(resize: (design: Design) => Design): Promise<void> {
    const { store, client } = this.deps;
    const resizes = [...this.resizes, resize];
    this.resizes = resizes;
    const change = (design: Design): Design => resizes.reduce((d, next) => next(d), design);
    await this.work("Making the tiles", async (isLatest) => {
      const { current } = store.getState();
      if (!current) return;
      const tiles = await client.tiles(change(current.design));
      if (!isLatest()) return;
      // parts may have been edited while the tiles were being made
      const now = store.getState().current!;
      const moved = refitParts(change(now.design), now.tiles.faces, tiles.faces);
      const next = { design: withPattern(fitJointPins(moved, tiles.joints), tiles), tiles };
      store.commit(next);
      this.reportRefit(now, next);
    });
  }

  private reportRefit(before: TiledDesign, after: TiledDesign): void {
    const kept = new Set(after.design.parts.map((p) => p.id));
    const removed = before.design.parts.map((p) => p.id).filter((id) => !kept.has(id));
    const wasBad = partProblems(before.design, before.tiles.faces);
    const unfit = [...partProblems(after.design, after.tiles.faces)].filter(([id]) => !wasBad.has(id));
    const count = `${removed.length} ${removed.length === 1 ? "part" : "parts"}`;
    const says = [
      ...(removed.length > 0 ? [`Removed ${count} whose place is gone: ${listed(removed)}. Undo brings them back.`] : []),
      ...(unfit.length > 0 ? [`${listed(unfit.map(([id]) => id))} no longer ${unfit.length === 1 ? "fits: move or remove it" : "fit: move or remove them"} in Electronics.`] : []),
    ];
    if (says.length > 0) this.deps.store.setStatus(says.join(" "), "bad");
    else this.deps.store.setStatus(`Made ${after.tiles.faces.length} tiles.`, "ok");
  }

  /** Runs one opening or resizing at a time as far as the page can tell */
  private async work(what: string, job: (isLatest: () => boolean) => Promise<void>): Promise<void> {
    const { store } = this.deps;
    const mine = ++this.latest;
    const isLatest = (): boolean => mine === this.latest;
    store.update({ busy: what });
    try {
      await job(isLatest);
    } catch (err) {
      if (isLatest() && !(err instanceof RouteStopped)) store.setStatus(sentence(err), "bad");
    } finally {
      if (isLatest()) {
        this.resizes = [];
        store.update({ busy: null });
      }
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
    this.deps.store.undo();
  }

  redo(): void {
    this.deps.store.redo();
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

  /** Turns a part by an angle, or by the next multiple of it that fits */
  turnPart(id: string, degrees: number): void {
    this.turn(id, (design, faces, part) => turnToFit(design, faces, part, degrees), degrees);
  }

  setTurn(id: string, rot: number): void {
    const part = this.partOf(id);
    if (!part || !Number.isFinite(rot)) return;
    this.turn(id, (design, faces) => {
      const there = turned(part, rot - part.rot);
      return fitsOnTile(design, faces, there).ok ? there : null;
    }, rot - part.rot);
  }

  private partOf(id: string): DesignPart | undefined {
    return this.deps.store.getState().current?.design.parts.find((p) => p.id === id);
  }

  private turn(id: string, find: (design: Design, faces: TiledDesign["tiles"]["faces"], part: DesignPart) => DesignPart | null, degrees: number): void {
    const { store } = this.deps;
    const { current } = store.getState();
    const part = this.partOf(id);
    if (!current || !part) return;
    const { design, tiles: { faces } } = current;
    const there = find(design, faces, part);
    if (there) {
      this.movePart(there);
      return;
    }
    const check = fitsOnTile(design, faces, turned(part, degrees));
    store.setStatus(`${id} cannot be turned that way here${check.ok ? "" : `: ${check.reason}`}.`, "bad");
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

  save(): void {
    const design = this.deps.store.getState().current?.design;
    if (design) this.deps.saveFile(`${exportBaseName(design.name, "design")}.json`, serializeDesign(design));
  }

  saveDraftNow(): void {
    if (this.unsaved === null) return;
    clearTimeout(this.unsaved);
    this.unsaved = null;
    const design = this.deps.store.getState().current?.design;
    if (!design) return;
    this.saved = design;
    try {
      saveDraft(this.deps.storage, design);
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

function listed(ids: readonly string[]): string {
  return ids.length < 2 ? ids.join("") : `${ids.slice(0, -1).join(", ")} and ${ids.at(-1)}`;
}
