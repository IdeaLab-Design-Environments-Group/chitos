import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Design } from "../../src/schema/design.js";
import type { NetScene } from "../../src/design/net-scene.js";
import { DesignExportModal } from "../../src/app/design-export-modal.js";
import * as dom from "../../src/ui/dom.js";
import { mixedRouted, mixedUnrouted } from "../fixtures/mixed-scene.js";
import { childrenByClass, type MockElement } from "../fixtures/mock-dom.js";
import { button, descendants, installNetDom, uninstallNetDom } from "../fixtures/net-dom.js";

const design = {
  version: 1, name: "Night light", pattern: mixedRouted.faces.map(({ flat, folded }) => ({ flat, folded })), parts: [], nets: [], pads: [], jointPins: [],
} as Design;
const passed: NetScene = { ...mixedRouted, result: { ...mixedRouted.result!, verification: { ...mixedRouted.result!.verification, ok: true, shorts: [], messages: [] } } };

let modal: DesignExportModal;
let saved: { filename: string; blob: Blob }[];
const body = () => (globalThis as any).document.body as MockElement;
const overlay = () => childByClass(body(), "sim-overlay")!;
const childByClass = (root: MockElement, name: string): MockElement | undefined => childrenByClass(root, name)[0];
const trigger = () => modal.dialog.trigger as unknown as MockElement;
const rows = () => childrenByClass(overlay(), "file-row");
const rowOf = (title: string) => rows().find((r) => descendants(r).some((n) => n.textContent === title))!;
const words = (node: MockElement) => descendants(node).map((n) => n.textContent).join(" ");
const warnings = () => childrenByClass(overlay(), "export-warning").filter((n) => !n.hidden).map((n) => n.textContent);

beforeEach(() => {
  installNetDom();
  saved = [];
  vi.spyOn(dom, "downloadBlob").mockImplementation((filename, blob) => void saved.push({ filename, blob }));
  modal = new DesignExportModal();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  uninstallNetDom();
});

describe("DesignExportModal", () => {
  it("waits for a design before it can be opened", () => {
    expect(trigger().disabled).toBe(true);
    modal.update({ design, scene: mixedUnrouted });
    expect(trigger().disabled).toBe(false);
    modal.update(null);
    expect(trigger().disabled).toBe(true);
  });

  it("lists each file with one line and a button", () => {
    modal.update({ design, scene: passed });
    trigger().click();
    expect(overlay().hidden).toBe(false);
    expect(rows()).toHaveLength(6);
    for (const row of rows()) {
      expect(childByClass(row, "file-about")!.textContent).not.toBe("");
      expect(childByClass(row, "file-download")!.disabled).toBe(false);
    }
    expect(warnings()).toEqual([]);
  });

  it("downloads one file under the design's name", async () => {
    modal.update({ design, scene: passed });
    trigger().click();
    childByClass(rowOf("Parts list"), "file-download")!.click();
    expect(saved.map((s) => s.filename)).toEqual(["Night-light-parts.csv"]);
    expect(saved[0]!.blob.type).toBe("text/csv");
    expect(await saved[0]!.blob.text()).toMatch(/Kind,Item/);
  });

  it("saves the STL as bytes", async () => {
    modal.update({ design, scene: passed });
    trigger().click();
    childByClass(rowOf("Tiles to 3D print"), "file-download")!.click();
    const bytes = new DataView(await saved[0]!.blob.arrayBuffer());
    expect(bytes.byteLength).toBe(84 + 50 * bytes.getUint32(80, true));
  });

  it("downloads all as separate files", () => {
    vi.useFakeTimers();
    modal.update({ design, scene: passed });
    trigger().click();
    button(overlay(), "Download all").click();
    vi.runAllTimers();
    expect(saved.map((s) => s.filename)).toEqual([
      "Night-light-tiles.svg", "Night-light-tiles.stl", "Night-light-parts.csv", "Night-light-cables.csv", "Night-light-threading.html", "Night-light.fkld",
    ]);
  });

  it("disables what needs cables and says why", () => {
    vi.useFakeTimers();
    modal.update({ design, scene: mixedUnrouted });
    trigger().click();
    for (const title of ["Cable list", "Threading guide"]) {
      expect(childByClass(rowOf(title), "file-download")!.disabled).toBe(true);
      expect(words(rowOf(title))).toContain("Route the design first.");
    }
    button(overlay(), "Download all").click();
    vi.runAllTimers();
    expect(saved).toHaveLength(4);
  });

  it("warns about a routing that is out of date or did not pass", () => {
    modal.update({ design, scene: passed, stale: true });
    trigger().click();
    expect(warnings()).toEqual([expect.stringMatching(/changed since it was routed/)]);
    const { result } = mixedRouted;
    modal.update({ design, scene: { ...mixedRouted, result: { ...result!, verification: { ok: false, nets: [], shorts: ["SIG touches BUS"], messages: [] } } } });
    expect(warnings()).toEqual([expect.stringMatching(/did not pass.*SIG touches BUS/)]);
    modal.update({ design, scene: mixedRouted });
    expect(warnings()).toEqual(["This routing is incomplete: 1 of 5 pads left out, so the object will not work as it is. Electronics says why."]);
    modal.update({ design, scene: mixedUnrouted, stale: true });
    expect(warnings()).toEqual([]);
  });

  it("follows the design while it is open", () => {
    modal.update({ design, scene: mixedUnrouted });
    trigger().click();
    modal.update({ design: { ...design, name: "Lamp" }, scene: passed });
    childByClass(rowOf("Cable list"), "file-download")!.click();
    expect(saved.map((s) => s.filename)).toEqual(["Lamp-cables.csv"]);
  });

  it("says which file could not be made", () => {
    modal.update({ design, scene: { ...passed, faces: null as unknown as NetScene["faces"] } });
    trigger().click();
    childByClass(rowOf("Tiles to 3D print"), "file-download")!.click();
    expect(saved).toEqual([]);
    expect(childByClass(overlay(), "sim-status")!.textContent).toMatch(/^Could not make Night-light-tiles\.stl/);
  });

  it("closes on Escape, on the cross and beside the dialog", () => {
    modal.update({ design, scene: passed });
    const closers = [
      () => (globalThis as any).document.dispatch("keydown", { key: "Escape" }),
      () => childByClass(overlay(), "sim-modal-close")!.click(),
      () => overlay().dispatch("click", { target: overlay() }),
    ];
    for (const close of closers) {
      trigger().click();
      expect(overlay().hidden).toBe(false);
      close();
      expect(overlay().hidden).toBe(true);
    }
  });

  it("closes when the design goes away", () => {
    modal.update({ design, scene: passed });
    trigger().click();
    modal.update(null);
    expect(overlay().hidden).toBe(true);
  });
});
