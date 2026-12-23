import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type DesignState, sceneOf } from "../../../src/model/design-store.js";
import { EXAMPLE_MESHES } from "../../../src/model/example-meshes.js";
import { DesignEditor, type EditorHandlers } from "../../../src/view/design-editor.js";
import { DesignExamples } from "../../../src/view/design-examples.js";
import { SimulateDialog, type StageView } from "../../../src/view/design-simulate.js";
import { splitPanes } from "../../../src/view/design-split.js";
import { DesignWorkspace, type WorkspaceHandlers } from "../../../src/view/design-workspace.js";
import { existsSync } from "node:fs";
import { all, emptyDesign, event, filledDesign, find, installDesignDom, result, spies, stateWith, textOf } from "./design-mock.js";
import { MockElement } from "./mock-dom.js";
import { button, type NetDom, uninstallNetDom } from "./net-dom.js";

let dom: NetDom;
const header = (): any => new MockElement("div");
const press = (key: string, rest: Record<string, unknown> = {}): any => {
  const e = event({ key, target: new MockElement("body"), ...rest });
  (document as any).dispatch("keydown", e);
  return e;
};
const settled = async (): Promise<void> => {
  for (let i = 0; i < 4; i++) await Promise.resolve();
};

beforeEach(() => {
  dom = installDesignDom();
  const place = { hash: "#/" };
  (globalThis as any).location = place;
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
  const setup = (load: () => Promise<any>) => {
    const on = spies<WorkspaceHandlers>("route", "stopRouting", "retry", "openElectronics");
    const workspace = new DesignWorkspace(on, load);
    const show = (state: DesignState): void => workspace.update(state, sceneOf(state));
    return { on, workspace, show };
  };

  it("hands the folded view the model that was opened while it loaded", async () => {
    const view = stageView();
    const { show, workspace } = setup(async () => view);
    const state = stateWith();
    show(state);
    await settled();
    expect(view.setScene.mock.calls[0]![0].faces).toBe(filledDesign.tiles.faces);
    expect(find(workspace.element, ".workspace-folded").children).toEqual([view.element]);
  });

  it("keeps the flat net when the 3D view cannot be loaded", async () => {
    const { show, workspace } = setup(() => Promise.reject(new Error("offline")));
    show(stateWith());
    await settled();
    expect(textOf(find(workspace.element, ".workspace-folded"))).toContain("could not be loaded");
    expect(all(workspace.element, "[data-tile]")).toHaveLength(4);
  });

  it("covers itself with what is going on until there is a model", () => {
    const { on, show, workspace } = setup(async () => stageView());
    const cover = find(workspace.element, ".workspace-cover");
    show(stateWith({ current: null, busy: "Opening the model" }));
    expect(textOf(cover)).toBe("Opening the model…");
    show(stateWith({ current: null, status: { msg: "The mesh is not closed.", kind: "bad" } }));
    button(cover, "Try again").click();
    expect(on.retry).toHaveBeenCalledOnce();
    show(stateWith());
    expect(cover.hidden).toBe(true);
  });

  it("marks both sides of the selected joint", () => {
    const { show, workspace } = setup(async () => stageView());
    show(stateWith({ joint: 0 }));
    expect(all(workspace.element, ".workspace-joint")).toHaveLength(2);
    show(stateWith());
    expect(all(workspace.element, ".workspace-joint")).toHaveLength(0);
  });

  it("fades a routing that is out of date", () => {
    const { show, workspace } = setup(async () => stageView());
    const routed = { ...filledDesign, result, stoppedEarly: false };
    show(stateWith({ routed }));
    expect(find(workspace.element, ".split").classList.contains("is-stale")).toBe(false);
    show(stateWith({ routed, current: emptyDesign }));
    expect(find(workspace.element, ".split").classList.contains("is-stale")).toBe(true);
  });
});

describe("splitPanes", () => {
  it("moves with the arrow keys within its limits and resets on a double click", () => {
    const root = splitPanes(new MockElement("div") as any, new MockElement("div") as any);
    const divider = find(root, ".split-divider");
    const share = (): string | null => divider.getAttribute("aria-valuenow");
    divider.dispatch("keydown", event({ key: "ArrowRight" }));
    expect(share()).toBe("55");
    for (let i = 0; i < 20; i++) divider.dispatch("keydown", event({ key: "ArrowLeft" }));
    expect(share()).toBe("20");
    divider.dispatch("dblclick");
    expect(share()).toBe("50");
  });
});

describe("DesignEditor", () => {
  const setup = (partial: Partial<DesignState> = {}) => {
    const on = spies<EditorHandlers>(
      "selectPart", "setTool", "placePart", "movePart", "togglePad", "undo", "redo", "route", "stopRouting", "turnPart", "setTurn",
      "removePart", "setPad", "addNet", "renameNet", "recolourNet", "removeNet", "fill", "removeAllParts",
    );
    const editor = new DesignEditor(on);
    editor.page.mount(header(), header());
    editor.page.open();
    const show = (more: Partial<DesignState>): void => {
      const state = stateWith(more);
      editor.update(state, sceneOf(state));
    };
    show(partial);
    return { on, editor, show };
  };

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

  it("says that the routing beside the net is from before the last change", () => {
    const routed = { ...filledDesign, result, stoppedEarly: false };
    const { editor, show } = setup({ routed });
    expect(find(editor.page.element, ".route-stale").hidden).toBe(true);
    show({ routed, current: emptyDesign });
    expect(find(editor.page.element, ".route-stale").hidden).toBe(false);
  });
});

describe("DesignPage", () => {
  it("opens from its header button, takes the focus and gives it back", () => {
    const top = header();
    const page = new DesignExamples(EXAMPLE_MESHES, vi.fn()).page;
    page.mount(top, header());
    const trigger = button(top, "Examples") as any;
    trigger.isConnected = true;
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
    const page = new DesignExamples(EXAMPLE_MESHES, vi.fn()).page;
    page.mount(header(), header());
    expect(page.isOpen).toBe(true);
    (location as any).hash = "#/";
    (window as any).dispatch("hashchange", {});
    expect(page.isOpen).toBe(false);
  });
});

describe("DesignExamples", () => {
  it("opens the one that is clicked and leaves the page", () => {
    const onPick = vi.fn();
    const { page } = new DesignExamples(EXAMPLE_MESHES, onPick);
    page.mount(header(), header());
    page.open();
    all(page.element, ".examples-card")[1]!.click();
    expect(onPick).toHaveBeenCalledWith(EXAMPLE_MESHES[1]);
    expect(page.isOpen).toBe(false);
  });

  it("has a picture and a mesh for each", () => {
    for (const { slug, file } of EXAMPLE_MESHES) {
      expect(existsSync(`public/examples/pictures/${slug}.svg`), slug).toBe(true);
      expect(existsSync(`public/examples/${file}`), file).toBe(true);
    }
  });
});

describe("SimulateDialog", () => {
  const scenes = () => {
    const folded = sceneOf(stateWith())!;
    return { folded, threading: { ...folded, result }, outOfDate: false };
  };
  const setup = (reduced = true) => {
    (window as any).matchMedia = () => ({ matches: reduced });
    const fold = stageView(true);
    const threading = stageView();
    const dialog = new SimulateDialog({ fold: async () => fold, threading: async () => threading });
    const top = header();
    dialog.mountTrigger(top);
    const overlay = (document.body as any as MockElement).children.at(-1)!;
    return { dialog, fold, threading, overlay, open: () => button(top, "Simulate").click(), trigger: button(top, "Simulate") };
  };

  it("waits for a model", () => {
    const { dialog, trigger } = setup();
    expect(trigger.disabled).toBe(true);
    dialog.update(scenes());
    expect(trigger.disabled).toBe(false);
  });

  it("shows the fold, then the threading with the parts as routed, and lets go of both", async () => {
    const { dialog, fold, threading, overlay, open } = setup();
    const both = scenes();
    dialog.update(both);
    open();
    await settled();
    expect(fold.setScene).toHaveBeenCalledWith(both.folded);
    button(overlay, "Threading").click();
    await settled();
    expect(fold.dispose).toHaveBeenCalledOnce();
    expect(threading.setScene).toHaveBeenCalledWith(both.threading);
    press("Escape");
    expect(dialog.isOpen).toBe(false);
    expect(threading.dispose).toHaveBeenCalledOnce();
  });

  it("folds once by itself until it is touched, and not at all with reduced motion", async () => {
    const still = setup();
    still.dialog.update(scenes());
    still.open();
    await settled();
    expect(still.fold.setFold).not.toHaveBeenCalled();

    const { dialog, fold, open } = setup(false);
    dialog.update(scenes());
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
    dialog.update(scenes());
    open();
    press("Escape");
    await settled();
    expect(fold.dispose).toHaveBeenCalledOnce();
    expect(fold.setScene).not.toHaveBeenCalled();
  });

  it("warns on the threading when the design changed", async () => {
    const { dialog, overlay, open } = setup();
    dialog.update({ ...scenes(), outOfDate: true });
    open();
    expect(find(overlay, ".simulate-note").hidden).toBe(true);
    button(overlay, "Threading").click();
    expect(find(overlay, ".simulate-note").hidden).toBe(false);
  });
});
