import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NetPanel, type NetHandlers } from "../../../src/view/design-nets.js";
import { JointList, type JointHandlers } from "../../../src/view/joint-list.js";
import { ModelPanel, type ModelHandlers } from "../../../src/view/model-panel.js";
import { PartList } from "../../../src/view/part-list.js";
import { PartMenu } from "../../../src/view/part-menu.js";
import { PartPanel, type PartHandlers } from "../../../src/view/part-panel.js";
import { all, emptyDesign, event, filledDesign, find, installDesignDom, spies, stateWith, textOf, tiles } from "./design-mock.js";
import type { MockElement } from "./mock-dom.js";
import { button, uninstallNetDom, withAttribute } from "./net-dom.js";

const { design } = filledDesign;
const labelled = (root: unknown, name: string): MockElement => withAttribute(root, "aria-label", name)[0]!;
const change = (input: MockElement, value: string): void => {
  input.value = value;
  input.dispatch("change");
};

beforeEach(() => void installDesignDom());
afterEach(uninstallNetDom);

describe("JointList", () => {
  const setup = (joints = tiles.joints, selected: number | null = null) => {
    const on = spies<JointHandlers>("selectJoint", "setPins");
    const list = new JointList(on);
    list.update({ design: { ...design, jointPins: [3] }, tiles: { ...tiles, joints } }, selected);
    return { on, list, rows: all(list.element, "tr").slice(1) };
  };

  it("shows each joint's length, what fits and the pins used", () => {
    const { rows } = setup();
    expect(rows).toHaveLength(tiles.joints.length);
    expect(textOf(rows[0])).toMatch(/^Seam 1 70 mm 5 pins Auto 2 3 4 5$/);
    expect(find(rows[0], "select").value).toBe("3");
    expect(find(rows[1], "select").value).toBe("");
  });

  it("offers no pins where no connector fits", () => {
    const { rows } = setup([{ ...tiles.joints[0]!, maxPins: 0 }]);
    expect(textOf(rows[0])).toBe("Seam 1 70 mm None –");
    expect(all(rows[0], "td")[2]!.title).toBe("No connector fits this joint the way the net folds");
  });

  it("selects by row, and lets go of the selected one", () => {
    const { on, rows } = setup(tiles.joints, 1);
    rows[0]!.dispatch("click");
    rows[1]!.dispatch("click");
    expect(on.selectJoint.mock.calls).toEqual([[0], [null]]);
  });

  it("sets the pins", () => {
    const { on, rows } = setup();
    change(find(rows[2], "select"), "4");
    change(find(rows[0], "select"), "");
    expect(on.setPins.mock.calls).toEqual([[2, 4], [0, null]]);
  });
});

describe("ModelPanel", () => {
  const setup = () => {
    const on = spies<ModelHandlers>("openFile", "save", "setLongestEdge", "setMaxTiles", "undo", "redo");
    const panel = new ModelPanel(on, ["stl", "obj"]);
    const [edge, max] = all(panel.element, "input").filter((n) => n.type === "number") as [MockElement, MockElement];
    return { on, panel, edge, max };
  };

  it("shows only the way in until there is a model", () => {
    const { panel } = setup();
    panel.update(stateWith({ current: null, busy: "Opening the model" }));
    expect(find(panel.element, ".model-about").hidden).toBe(true);
    expect(find(panel.element, ".status").textContent).toBe("Opening the model…");
    expect(textOf(panel.element)).toContain("STL, OBJ, or a saved design");
    expect(find(panel.element, ".status").className).toContain("is-busy");
  });

  it("shows the size, the facts and what the tiler noted", () => {
    const { panel, edge, max } = setup();
    const hinges = tiles.joints.filter((j) => j.hinge).length;
    panel.update(stateWith({ current: { ...filledDesign, tiles: { ...tiles, notes: ["merged two faces"] } } }));
    expect([edge.value, max.value]).toEqual(["70", String(design.maxTiles)]);
    expect(find(panel.element, ".model-notes").children.map((n) => n.textContent)).toEqual(["Merged two faces"]);
    expect(textOf(find(panel.element, ".model-facts"))).toBe(`Tiles 4 Sheets 1 Joints 6 Hinges ${hinges} Seams ${6 - hinges}`);
    expect(all(panel.element, "table")).toHaveLength(0);
  });

  it("puts what was lost above the counts, so that a long message does not push it out of sight", () => {
    const { panel } = setup();
    panel.update(stateWith({ current: { ...filledDesign, tiles: { ...tiles, notes: ["vents removed 23%"] } } }));
    const text = textOf(find(panel.element, ".model-about"));
    expect(text.indexOf("Vents removed 23%")).toBeGreaterThan(text.indexOf("Maximum tiles"));
    expect(text.indexOf("Vents removed 23%")).toBeLessThan(text.indexOf("Joints"));
  });

  it("asks for another size, and puts a refused one back", () => {
    const { on, panel, edge } = setup();
    panel.update(stateWith());
    change(edge, "90");
    expect(on.setLongestEdge).toHaveBeenCalledWith(90);
    panel.update(stateWith({ busy: "Making the tiles" }));
    expect(edge.value).toBe("90");
    panel.update(stateWith({ status: { msg: "Too large.", kind: "bad" } }));
    expect(edge.value).toBe("70");
    change(edge, " ");
    expect(on.setLongestEdge).toHaveBeenLastCalledWith(Number.NaN);
  });

  it("opens a file dropped anywhere on the page", () => {
    const { on } = setup();
    const file = { name: "cube.stl" };
    const drop = event({ dataTransfer: { files: [file] } });
    (document as any).dispatch("drop", drop);
    expect(drop.preventDefault).toHaveBeenCalled();
    expect(on.openFile).toHaveBeenCalledWith(file);
  });

  it("undoes only when there is something to undo", () => {
    const { on, panel } = setup();
    panel.update(stateWith({ canUndo: true }));
    expect(labelled(panel.element, "Redo").disabled).toBe(true);
    labelled(panel.element, "Undo").click();
    expect(on.undo).toHaveBeenCalledOnce();
  });
});

describe("NetPanel", () => {
  const setup = (open: string | null) => {
    const on = spies<NetHandlers>("addNet", "renameNet", "recolourNet", "removeNet", "pickNet", "setPad");
    const panel = new NetPanel(on);
    panel.update(design, open);
    return { on, panel };
  };

  it("lists the nets and opens and closes one", () => {
    const closed = setup(null);
    const [pwr] = all(closed.panel.element, ".net-item");
    expect(textOf(pwr)).toBe(`PWR ${design.pads.filter((p) => p.net === "PWR").length} pads`);
    pwr!.click();
    expect(closed.on.pickNet).toHaveBeenCalledWith("PWR");
    const open = setup("PWR");
    find(open.panel.element, ".net-item").click();
    expect(open.on.pickNet).toHaveBeenCalledWith(null);
  });

  it("renames, and keeps the old name in the field when the new one is refused", () => {
    const { on, panel } = setup("PWR");
    const field = labelled(panel.element, "Name of the net");
    on.renameNet.mockReturnValue(false);
    change(field, "GND");
    expect(on.renameNet).toHaveBeenCalledWith("PWR", "GND");
    expect(field.value).toBe("PWR");
  });

  it("recolours, removes and takes a pad off", () => {
    const { on, panel } = setup("PWR");
    change(labelled(panel.element, "Colour of PWR"), "#00ff00");
    expect(on.recolourNet).toHaveBeenCalledWith("PWR", "#00ff00");
    const first = design.pads.find((p) => p.net === "PWR")!;
    labelled(panel.element, `Take ${first.part} pad ${first.pad} off PWR`).click();
    expect(on.setPad).toHaveBeenCalledWith(first.part, first.pad, null);
    button(panel.element, "Remove").click();
    expect(on.removeNet).toHaveBeenCalledWith("PWR");
  });

  it("keeps the focus where it was when it is drawn again", () => {
    const { panel } = setup("PWR");
    (labelled(panel.element, "Name of the net") as any).focus();
    panel.update(design, "PWR");
    expect(document.activeElement).toBe(labelled(panel.element, "Name of the net"));
  });
});

describe("PartPanel", () => {
  const setup = (part: string | null, problem?: string) => {
    const on = spies<PartHandlers>("turnPart", "setTurn", "removePart", "setPad");
    const panel = new PartPanel(on);
    panel.update(design, part, problem);
    return { on, panel };
  };

  it("is there only for a selected part", () => {
    expect(setup(null).panel.element.hidden).toBe(true);
    expect(textOf(setup("D1", "overlaps BT1").panel.element)).toContain("Does not fit: overlaps BT1.");
  });

  it("turns by button and by angle", () => {
    const { on, panel } = setup("D1");
    labelled(panel.element, "Turn left 90° (R)").click();
    labelled(panel.element, "Turn right 90°").click();
    change(labelled(panel.element, "Turn of D1 in degrees"), "45");
    expect(on.turnPart.mock.calls).toEqual([["D1", 90], ["D1", -90]]);
    expect(on.setTurn).toHaveBeenCalledWith("D1", 45);
  });

  it("puts each pad on a net or on none", () => {
    const { on, panel } = setup("D1");
    const [first] = all(panel.element, "select");
    expect(first!.value).toBe(design.pads.find((p) => p.part === "D1" && p.pad === "1")!.net);
    change(first!, "");
    expect(on.setPad).toHaveBeenLastCalledWith("D1", "1", null);
    change(first!, "PWR");
    expect(on.setPad).toHaveBeenLastCalledWith("D1", "1", "PWR");
  });

  it("leaves out pads without a name, which only hold the part down", () => {
    const header = { ...design.parts[0]!, id: "J1", footprint: "Header_JST_PH_1x02_P2mm_Vertical_SMD" };
    const panel = new PartPanel(spies<PartHandlers>("setPad"));
    panel.update({ ...design, parts: [header] }, "J1", undefined);
    expect(all(panel.element, ".part-pad-name").map((n) => n.textContent)).toEqual(["Pad 1", "Pad 2"]);
  });
});

describe("PartList", () => {
  it("marks parts that do not fit and parts without a net, and toggles the selection", () => {
    const onSelect = vi.fn();
    const list = new PartList(onSelect);
    list.update({ ...design, pads: design.pads.filter((p) => p.part !== "D2") }, "D3", new Map([["D1", "off the tile"]]));
    const row = (id: string): MockElement => all(list.element, ".part-item").find((n) => textOf(n).startsWith(`${id} `))!;
    expect(textOf(row("D1"))).toContain("does not fit");
    expect(textOf(row("D2"))).toContain("no net");
    row("D1").click();
    row("D3").click();
    expect(onSelect.mock.calls).toEqual([["D1"], [null]]);
  });

  it("scrolls to the selected part once, not at every change", () => {
    const list = new PartList(vi.fn());
    const scroll = vi.spyOn(Object.getPrototypeOf(list.element), "scrollIntoView");
    list.update(design, "D3", new Map());
    list.update({ ...design }, "D3", new Map());
    expect(scroll).toHaveBeenCalledOnce();
  });

  it("says how to begin when there are none", () => {
    const list = new PartList(vi.fn());
    list.update(emptyDesign.design, null, new Map());
    expect(textOf(list.element)).toContain("Pick a part, then click a tile to place it.");
  });
});

describe("PartMenu", () => {
  const setup = () => {
    const onPick = vi.fn();
    const menu = new PartMenu(onPick);
    const panel = find(menu.element, ".part-menu-panel");
    find(menu.element, ".part-menu-trigger").click();
    const search = (words: string): void => {
      const field = find(panel, "input");
      field.value = words;
      field.dispatch("input");
    };
    return { onPick, menu, panel, search };
  };

  it("picks a part and closes", () => {
    const { onPick, panel, search } = setup();
    search("LED 1206");
    find(panel, ".part-row").click();
    expect(onPick).toHaveBeenCalledWith("LED_1206");
    expect(panel.hidden).toBe(true);
  });

  it("takes the first match with Enter, and only a part that can be wired", () => {
    const { onPick, panel, search } = setup();
    search("r_1206");
    panel.dispatch("keydown", event({ key: "Enter", target: find(panel, "input") }));
    expect(onPick).toHaveBeenCalledWith("R_1206");
  });

  it("shows why a part cannot be used", () => {
    const { panel } = setup();
    const blocked = all(panel, ".part-row").filter((n) => n.disabled);
    expect(blocked.length).toBeGreaterThan(0);
    for (const row of blocked) expect(textOf(row)).toMatch(/Cannot be wired: /);
  });

  it("closes on Escape without anything else hearing it, and says when nothing matches", () => {
    const { menu, panel, search } = setup();
    search("zzz");
    expect(textOf(panel)).toContain('No part matches "zzz".');
    const escape = event({ key: "Escape" });
    panel.dispatch("keydown", escape);
    expect(escape.stopPropagation).toHaveBeenCalled();
    expect(panel.hidden).toBe(true);
    expect(document.activeElement).toBe(find(menu.element, ".part-menu-trigger"));
  });
});
