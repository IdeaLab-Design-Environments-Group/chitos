import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type DesignState, sceneOf } from "../../src/design/design-store.js";
import { BOARD_EXAMPLES, CIRCUIT_EXAMPLES, modelOf, TRACEFORM_1_EXAMPLES } from "../../src/design/examples.js";
import { DesignEditor, type EditorHandlers } from "../../src/editor/design-editor.js";
import { examplesPage } from "../../src/app/design-examples.js";
import { FoldedPane } from "../../src/editor/design-folded.js";
import { SimulateDialog, type StageView } from "../../src/app/design-simulate.js";
import { splitPanes } from "../../src/editor/design-split.js";
import { DesignWorkspace } from "../../src/app/design-workspace.js";
import { existsSync } from "node:fs";
import { all, emptyDesign, event, filledDesign, find, result, spies, stateWith, textOf, tiles } from "../fixtures/design-mock.js";
import { MockElement } from "../fixtures/mock-dom.js";
import { button, installNetDom, type NetDom, uninstallNetDom } from "../fixtures/net-dom.js";

const GROUPS = [
  { title: "Circuits", intro: "", examples: CIRCUIT_EXAMPLES },
  { title: "Microcontrollers", intro: "", examples: BOARD_EXAMPLES },
  { title: "Traceform 1.0 examples", intro: "", examples: TRACEFORM_1_EXAMPLES },
];

let dom: NetDom;
const header = (): any => new MockElement("div");
const main = (): any => (document.body as any as MockElement).appendChild(new MockElement("main"));
const press = (key: string, rest: Record<string, unknown> = {}): any => {
  const e = event({ key, target: new MockElement("body"), ...rest });
  (document as any).dispatch("keydown", e);
  return e;
};
const settled = async (): Promise<void> => {
  for (let i = 0; i < 4; i++) await Promise.resolve();
};

beforeEach(() => {
  dom = installNetDom();
  (globalThis as any).location = { hash: "#/" };
});
afterEach(() => {
  delete (globalThis as any).location;
  uninstallNetDom();
});

function stageView(folds = false) {
  const element = new MockElement("div") as any;
  return { element, setScene: vi.fn(), dispose: vi.fn(), ...(folds && { setFold: vi.fn() }) } satisfies StageView;
}

describe("DesignWorkspace", () => {
  const setup = () => {
    const retry = vi.fn();
    return { retry, workspace: new DesignWorkspace(retry) };
  };
  const routed = { ...filledDesign, result, stoppedEarly: false };

  it("shows only the bare flat tiles, however far the electronics are", () => {
    const { workspace } = setup();
    workspace.update(stateWith({ routed }));
    expect(all(workspace.element, "[data-tile]")).toHaveLength(4);
    for (const other of ["[data-part]", "[data-connector]", ".folded-pane"]) expect(all(workspace.element, other)).toHaveLength(0);
    expect(all(workspace.element, "button").filter((b) => !b.parent!.hidden).map((b) => b.textContent)).toEqual(["Fit"]);
  });

  it("draws again for other tiles only", () => {
    const { workspace } = setup();
    workspace.update(stateWith());
    const drawn = all(workspace.element, "[data-tile]")[0];
    workspace.update(stateWith({ current: emptyDesign }));
    expect(all(workspace.element, "[data-tile]")[0] === drawn).toBe(true);
    workspace.update(stateWith({ current: { ...filledDesign, tiles: { ...tiles } } }));
    expect(all(workspace.element, "[data-tile]")[0] === drawn).toBe(false);
  });

  it("covers itself with what is going on until there is a model", () => {
    const { retry, workspace } = setup();
    const cover = find(workspace.element, ".workspace-cover");
    workspace.update(stateWith({ current: null, busy: "Opening the model" }));
    expect(textOf(cover)).toBe("Opening the model…");
    workspace.update(stateWith({ current: null, status: { msg: "The mesh is not closed.", kind: "bad" } }));
    button(cover, "Try again").click();
    expect(retry).toHaveBeenCalledOnce();
    workspace.update(stateWith());
    expect(cover.hidden).toBe(true);
  });
});

describe("splitPanes", () => {
  it("moves with the arrow keys within its limits and resets on a double click", () => {
    const root = splitPanes(new MockElement("div") as any, new MockElement("div") as any, 60);
    const divider = find(root, ".split-divider");
    const share = (): string | null => divider.getAttribute("aria-valuenow");
    expect(share()).toBe("60");
    divider.dispatch("keydown", event({ key: "ArrowRight" }));
    expect(share()).toBe("65");
    for (let i = 0; i < 20; i++) divider.dispatch("keydown", event({ key: "ArrowLeft" }));
    expect(share()).toBe("20");
    divider.dispatch("dblclick");
    expect(share()).toBe("60");
  });
});

describe("DesignEditor", () => {
  const setup = (partial: Partial<DesignState> = {}, open = true) => {
    const on = spies<EditorHandlers>(
      "selectPart", "setTool", "placePart", "movePart", "togglePad", "undo", "redo", "route", "stopRouting", "turnPart", "setTurn",
      "removePart", "setPad", "addNet", "renameNet", "recolourNet", "removeNet", "fill", "removeAllParts", "selectJoint", "setPins", "closed",
    );
    const folded = stageView();
    const load = vi.fn(async () => folded);
    const editor = new DesignEditor(on, load);
    const top = header();
    editor.page.mount(top, main());
    const show = (more: Partial<DesignState>): void => {
      const state = stateWith(more);
      editor.update(state, sceneOf(state));
    };
    if (open) editor.page.open();
    show(partial);
    return { on, editor, show, load, folded, top };
  };
  const routed = { ...filledDesign, result, stoppedEarly: false };

  it("turns and removes the selected part with the keys", () => {
    const { on } = setup({ part: "D1" });
    press("r");
    press("R", { shiftKey: true });
    press("Delete");
    expect(on.turnPart.mock.calls).toEqual([["D1", 90], ["D1", 15]]);
    expect(on.removePart).toHaveBeenCalledWith("D1");
  });

  it("turns the part being placed instead", () => {
    const { on } = setup({ part: "D1", tool: { kind: "place", footprint: "R_1206", rot: 270 } });
    press("r");
    expect(on.setTool).toHaveBeenCalledWith({ kind: "place", footprint: "R_1206", rot: 0 });
    expect(on.turnPart).not.toHaveBeenCalled();
  });

  it("gives up the tool on Escape, then the selection", () => {
    const { on, show } = setup({ part: "D1", tool: { kind: "wire", net: "PWR" } });
    press("Escape");
    expect(on.setTool).toHaveBeenCalledWith(null);
    show({ part: "D1" });
    press("Escape");
    expect(on.selectPart).toHaveBeenCalledWith(null);
    expect(on.selectJoint).toHaveBeenCalledWith(null);
  });

  it("leaves the keys alone while typing and on the other pages", () => {
    const { on, editor } = setup({ part: "D1" });
    press("r", { target: new MockElement("input") });
    press("Delete", { target: new MockElement("select") });
    press("r", { metaKey: true });
    editor.page.close();
    press("Delete");
    expect(on.turnPart).not.toHaveBeenCalled();
    expect(on.removePart).not.toHaveBeenCalled();
  });

  it("can only be used once there is a design", () => {
    const { editor, show } = setup({ current: null, busy: "Opening the model" });
    const toolbar = find(editor.page.element, ".de-toolbar") as any;
    expect(toolbar.inert).toBe(true);
    expect(find(editor.page.element, ".el-status").textContent).toBe("Opening the model…");
    show({});
    expect(toolbar.inert).toBe(false);
  });

  it("folds the model with its parts and cables beside the net, once the page is open", async () => {
    const { editor, folded, load } = setup({ routed }, false);
    expect(load).not.toHaveBeenCalled();
    editor.page.open();
    await settled();
    expect(folded.setScene.mock.calls[0]![0]).toMatchObject({ result, components: { length: 13 } });
    expect(folded.setScene.mock.calls[0]![1]).toBe(filledDesign.design.pattern);
  });

  it("catches up with a routing that went on while it was closed", async () => {
    const routing = { ...filledDesign, startedAt: Date.now(), best: null };
    const { editor, folded, on, show } = setup({ routing });
    await settled();
    editor.page.close();
    expect(on.stopRouting).not.toHaveBeenCalled();
    expect(on.closed).toHaveBeenCalledOnce();
    show({ routing: { ...routing, best: result } });
    expect(folded.setScene).toHaveBeenCalledOnce();
    editor.page.open();
    expect(folded.setScene.mock.calls[1]![0].result).toBe(result);
    expect(textOf(find(editor.page.element, ".route-words"))).toContain("Best so far");
  });

  it("stops its clock when a routing ends while it is closed", async () => {
    const { editor, show } = setup({ routing: { ...filledDesign, startedAt: Date.now(), best: null } });
    await settled();
    editor.page.close();
    const [start, stop] = [vi.spyOn(globalThis, "setInterval"), vi.spyOn(globalThis, "clearInterval")];
    show({ routing: null });
    expect(start).not.toHaveBeenCalled();
    expect(stop.mock.calls.some(([clock]) => clock !== undefined)).toBe(true);
    start.mockRestore();
    stop.mockRestore();
  });

  it("lists the joints, unless there are none", () => {
    const { editor, on, show } = setup({ joint: 1 });
    const rows = all(find(editor.page.element, ".joints-table"), "tr").slice(1);
    expect(rows.map((r) => r.classList.contains("is-selected"))).toEqual(tiles.joints.map((_, i) => i === 1));
    rows[0]!.dispatch("click");
    expect(on.selectJoint).toHaveBeenCalledWith(0);
    const section = find(editor.page.element, ".joints").parent as any;
    expect(section.hidden).toBe(false);
    show({ current: { ...filledDesign, tiles: { ...tiles, joints: [] } } });
    expect(section.hidden).toBe(true);
  });

  it("sums the circuit up on its header button", () => {
    const { show, top } = setup();
    const note = find(top, ".el-nav-note");
    expect(note.textContent).toBe("13 parts, not routed");
    show({ routed });
    expect(note.textContent).toBe("13 parts, routed");
    show({ current: emptyDesign });
    expect(note.textContent).toBe("");
  });

  it("says that the routing beside the net is from before the last change", () => {
    const { editor, show } = setup({ routed });
    expect(find(editor.page.element, ".route-stale").hidden).toBe(true);
    show({ routed, current: emptyDesign });
    expect(find(editor.page.element, ".route-stale").hidden).toBe(false);
  });
});

describe("Page", () => {
  it("opens from its header button, takes the focus and gives it back", () => {
    const top = header();
    const page = examplesPage(GROUPS, vi.fn());
    page.mount(top, main());
    const trigger = button(top, "Examples") as any;
    trigger.focus();
    trigger.click();
    expect(page.isOpen).toBe(true);
    expect((location as any).hash).toBe("#/examples");
    expect(document.body.classList.contains("is-examples")).toBe(true);
    expect((document.activeElement as any).textContent).toBe("← Model");
    button(page.element, "← Model").click();
    expect(page.isOpen).toBe(false);
    expect(document.activeElement).toBe(trigger);
  });

  it("opens at once when the address names it, and follows the back button", () => {
    (location as any).hash = "#/examples";
    const page = examplesPage(GROUPS, vi.fn());
    page.mount(header(), main());
    expect(page.isOpen).toBe(true);
    (location as any).hash = "#/";
    (window as any).dispatch("hashchange", {});
    expect(page.isOpen).toBe(false);
  });
});

describe("examplesPage", () => {
  it("opens the one that is clicked and leaves the page", () => {
    const onPick = vi.fn();
    const page = examplesPage(GROUPS, onPick);
    page.mount(header(), main());
    page.open();
    all(page.element, ".examples-card")[1]!.click();
    expect(onPick).toHaveBeenCalledWith(CIRCUIT_EXAMPLES[1]);
    expect(page.isOpen).toBe(false);
  });

  it("shows each folded and flat", () => {
    const page = examplesPage(GROUPS, vi.fn());
    const cards = all(page.element, ".examples-card");
    expect(cards.map((card) => textOf(find(card, ".examples-title") as any))).toEqual([...CIRCUIT_EXAMPLES, ...BOARD_EXAMPLES, ...TRACEFORM_1_EXAMPLES].map((e) => e.title));
    expect(all(page.element, ".examples-about").map((about) => textOf(about))).toEqual(BOARD_EXAMPLES.map((e) => e.about));
    expect(all(page.element, ".examples-heading").map((heading) => textOf(heading))).toEqual(["Circuits", "Microcontrollers", "Traceform 1.0 examples"]);
    const pictures = (card: MockElement): string[] => [".examples-folded", ".examples-flat"].map((name) => (find(card, name) as any).src);
    expect(pictures(cards[0]!)).toEqual(["examples/pictures/tetrahedron.svg", "examples/pictures/tetrahedron-flat.svg"]);
    expect(pictures(cards[CIRCUIT_EXAMPLES.length]!)).toEqual([`examples/pictures/${modelOf(BOARD_EXAMPLES[0]!)}.svg`, `examples/pictures/${modelOf(BOARD_EXAMPLES[0]!)}-flat.svg`]);
  });

  it("has both pictures and an FKLD file for each", () => {
    for (const example of [...CIRCUIT_EXAMPLES, ...BOARD_EXAMPLES, ...TRACEFORM_1_EXAMPLES]) {
      const { slug } = example;
      for (const name of [modelOf(example), `${modelOf(example)}-flat`]) expect(existsSync(`public/examples/pictures/${name}.svg`), name).toBe(true);
      expect(existsSync(`public/examples/${slug}.fkld`), slug).toBe(true);
    }
  });
});

describe("FoldedPane", () => {
  it("keeps to a note when the 3D view cannot be loaded", async () => {
    const pane = new FoldedPane(() => Promise.reject(new Error("offline")));
    pane.setScene(null, null);
    await settled();
    expect(textOf(pane.element as any)).toContain("could not be loaded");
  });
});

describe("SimulateDialog", () => {
  const scenes = () => {
    const folded = sceneOf(stateWith())!;
    return { folded, threading: { ...folded, result }, outOfDate: false, pattern: filledDesign.design.pattern };
  };
  const setup = (reduced = true) => {
    (window as any).matchMedia = () => ({ matches: reduced });
    const fold = stageView(true);
    const threading = stageView();
    const routing = { route: vi.fn(), stopRouting: vi.fn() };
    const dialog = new SimulateDialog(routing, { fold: async () => fold, threading: async () => threading });
    const trigger = dialog.dialog.trigger as any as MockElement;
    const overlay = (document.body as any as MockElement).children.at(-1)!;
    return { dialog, routing, fold, threading, overlay, open: () => trigger.click(), trigger };
  };

  it("waits for a model", () => {
    const { dialog, trigger } = setup();
    expect(trigger.disabled).toBe(true);
    dialog.update(scenes(), stateWith());
    expect(trigger.disabled).toBe(false);
  });

  it("shows the fold, then the threading with the parts as routed, and lets go of both", async () => {
    const { dialog, fold, threading, overlay, open } = setup();
    const both = scenes();
    dialog.update(both, stateWith());
    open();
    await settled();
    expect(fold.setScene).toHaveBeenCalledWith(both.folded, both.pattern);
    button(overlay, "Threading").click();
    await settled();
    expect(fold.dispose).toHaveBeenCalledOnce();
    expect(threading.setScene).toHaveBeenCalledWith(both.threading, both.pattern);
    press("Escape");
    expect(dialog.dialog.isOpen).toBe(false);
    expect(threading.dispose).toHaveBeenCalledOnce();
  });

  it("folds once by itself until it is touched, and not at all with reduced motion", async () => {
    const still = setup();
    still.dialog.update(scenes(), stateWith());
    still.open();
    await settled();
    expect(still.fold.setFold).not.toHaveBeenCalled();

    const { dialog, fold, open } = setup(false);
    dialog.update(scenes(), stateWith());
    open();
    await settled();
    dom.frame(0);
    dom.frame(800);
    expect(fold.setFold).toHaveBeenLastCalledWith(0.5);
    fold.element.dispatch("pointerdown");
    dom.frame(1600);
    expect(fold.setFold).toHaveBeenLastCalledWith(0.5);
  });

  it("drops a view that arrives after closing", async () => {
    const { dialog, fold, open } = setup();
    dialog.update(scenes(), stateWith());
    open();
    press("Escape");
    await settled();
    expect(fold.dispose).toHaveBeenCalledOnce();
    expect(fold.setScene).not.toHaveBeenCalled();
  });

  it("offers to route on the threading alone, until the routing is that of the design", () => {
    const { dialog, routing, overlay, open } = setup();
    const { threading, ...rest } = scenes();
    const pane = () => find(overlay, ".simulate-route");
    dialog.update({ ...rest, threading: { ...threading, result: null } }, stateWith());
    open();
    expect(pane().hidden).toBe(true);
    button(overlay, "Threading").click();
    expect(pane().hidden).toBe(false);
    button(overlay, "Route").click();
    expect(routing.route).toHaveBeenCalledOnce();
    dialog.update(scenes(), stateWith());
    expect(pane().hidden).toBe(true);
    dialog.update({ ...scenes(), outOfDate: true }, stateWith());
    expect(pane().hidden).toBe(false);
  });
});
