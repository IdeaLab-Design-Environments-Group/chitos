import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RouteResult } from "../../src/schema/route-result.js";
import { all, emptyDesign, filledDesign, find, installDesignDom, result, textOf, tiles } from "../fixtures/design-mock.js";
import { serializeDesign } from "../../src/design/design-io.js";
import { MockElement } from "../fixtures/mock-dom.js";
import { button, descendants, uninstallNetDom, withAttribute } from "../fixtures/net-dom.js";

for (const name of ["app/styles", "viewer/styles-net", "editor/styles-design", "app/styles-export"]) vi.doMock(`../../src/${name}.css`, () => ({}));

vi.mock("../../src/ui/layout.js", () => ({ installResizableLayout: vi.fn() }));

vi.mock("../../src/viewer/net-folded-view.js", () => ({ NetFoldedView: class { element = new MockElement("div"); setScene(): void {} } }));

const client = { tiles: vi.fn(async () => ({ tiles, pattern: emptyDesign.design.pattern })), route: vi.fn(), cancel: vi.fn() };
vi.mock("../../src/engine/router-client.js", async (original) => ({ ...(await original<object>()), browserRouterClient: () => client }));

const HOUSE = serializeDesign({ ...filledDesign.design, name: "House" }, tiles);

describe("main.ts", () => {
  let page: Record<string, MockElement>;

  beforeEach(() => {
    vi.resetModules();
    installDesignDom();
    page = { app: new MockElement("main"), header: new MockElement("header") };
    const doc = document as any;
    doc.body.append(...Object.values(page));
    doc.getElementById = (id: string) => (id === "app" ? page.app : null);
    doc.querySelector = (selector: string) => (selector === ".app-header" ? page.header : null);
    const items = new Map<string, string>();
    (window as any).localStorage = { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => items.set(k, v) };
    vi.stubGlobal("location", { hash: "#/" });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(HOUSE)));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    uninstallNetDom();
  });

  const start = async (): Promise<void> => {
    await import("../../src/app/main.js");
    await vi.waitFor(() => expect(textOf(find(page.app, ".status"))).not.toMatch(/…$/));
  };

  const electronics = (): MockElement => (document.body as any as MockElement).children.find((n) => n.className.includes("el-page"))!;

  it("opens the first example filled and unrouted, with the header in working order", async () => {
    await start();
    expect(find(page.app, ".model-name").textContent).toBe("House");
    expect(client.route).not.toHaveBeenCalled();
    const buttons = descendants(page.header).filter((n) => n.tagName === "button").map(textOf);
    expect(buttons).toEqual(["Simulate", "Electronics 13 parts, not routed", "Export", "Examples"]);
  });

  it("keeps the electronics off the model page", async () => {
    await start();
    expect(all(page.app, "[data-tile]")).toHaveLength(4);
    for (const electric of ["[data-part]", ".route-bar", ".joints-table", ".net-legend"]) {
      expect(all(page.app, electric), electric).toHaveLength(0);
      expect(all(document.body, electric), electric).not.toHaveLength(0);
    }
  });

  it("goes on routing when Electronics is closed", async () => {
    await start();
    let progress: (best: RouteResult) => void = () => {};
    client.route.mockImplementation((_design: unknown, options: any) => {
      progress = options.onSolution;
      return new Promise(() => {});
    });
    button(page.header, "Electronics").click();
    button(electronics(), "Route").click();
    button(electronics(), "← Model").click();
    expect(client.cancel).not.toHaveBeenCalled();
    progress(result);
    expect(textOf(page.header)).toContain("13 parts, routing");
    button(page.header, "Electronics").click();
    expect(textOf(find(electronics(), ".route-words"))).toMatch(/^Routing, 0 s Best so far/);
  });

  it("leaves what was said about the electronics behind, and says when undo changed them", async () => {
    await start();
    const status = (): string => find(page.app, ".status").textContent;
    button(page.header, "Electronics").click();
    button(electronics(), "Fill: LED at every corner + coin cell").click();
    expect(status()).toMatch(/13 parts|LED/);
    button(electronics(), "← Model").click();
    expect(status()).toBe("");
    withAttribute(page.app, "aria-label", "Undo")[0]!.click();
    expect(status()).toBe("Undid a change to the electronics.");
    withAttribute(page.app, "aria-label", "Redo")[0]!.click();
    expect(status()).toBe("Redid a change to the electronics.");
  });

  it("undoes with the keyboard, but not while typing", async () => {
    await start();
    const press = (rest: object): void => (document as any).dispatch("keydown", { key: "z", metaKey: true, preventDefault: vi.fn(), target: page.app, ...rest });
    const parts = (): string => find(document.body, ".part-list").children.length.toString();
    const before = parts();
    button(document.body, "Remove all parts").click();
    expect(parts()).not.toBe(before);
    press({ target: new MockElement("input") });
    expect(parts()).not.toBe(before);
    press({});
    expect(parts()).toBe(before);
    press({ shiftKey: true });
    expect(parts()).not.toBe(before);
  });

  it("saves the draft when the page is left", async () => {
    await start();
    (window as any).dispatch("pagehide", {});
    const { loadDraft } = await import("../../src/design/design-io.js");
    expect(loadDraft((window as any).localStorage)?.design.name).toBe("House");
  });

  it("works without storage", async () => {
    Object.defineProperty(window, "localStorage", { get: () => { throw new Error("denied"); } });
    await start();
    expect(find(page.app, ".model-name").textContent).toBe("House");
  });

  it("puts uncaught errors on the status line", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await start();
    (window as any).dispatch("error", { error: new Error("kaboom") });
    expect(find(page.app, ".status").textContent).toBe("Something went wrong: kaboom");
    (window as any).dispatch("unhandledrejection", { reason: "nope" });
    expect(find(page.app, ".status").textContent).toBe("Something went wrong: nope");
    log.mockRestore();
  });

  it("throws when the #app root is missing", async () => {
    (document as any).getElementById = () => null;
    await expect(import("../../src/app/main.js")).rejects.toThrow(/Missing #app root/);
  });
});
