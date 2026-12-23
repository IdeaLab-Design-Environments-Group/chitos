import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDesignDom, find, textOf, tiles } from "./view/design-mock.js";
import { MockElement } from "./view/mock-dom.js";
import { button, descendants, uninstallNetDom } from "./view/net-dom.js";

for (const name of ["styles", "styles-net", "styles-design"]) vi.doMock(`../../src/${name}.css`, () => ({}));

vi.mock("../../src/view/layout.js", () => ({ installResizableLayout: vi.fn() }));

const client = { tiles: vi.fn(async () => tiles), route: vi.fn(), cancel: vi.fn() };
vi.mock("../../src/services/router-client.js", async (original) => ({ ...(await original<object>()), browserRouterClient: () => client }));

const TETRA = "solid t\n" + [[[0, 0, 0], [0, 1, 0], [1, 0, 0]], [[0, 0, 0], [1, 0, 0], [0, 0, 1]], [[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[0, 0, 0], [0, 0, 1], [0, 1, 0]]]
  .map((f) => `facet normal 0 0 0\nouter loop\n${f.map((v) => `vertex ${v.join(" ")}`).join("\n")}\nendloop\nendfacet`).join("\n") + "\nendsolid t\n";

describe("main.ts", () => {
  let page: Record<string, MockElement>;

  beforeEach(() => {
    vi.resetModules();
    installDesignDom();
    page = { app: new MockElement("main"), header: new MockElement("header"), legend: new MockElement("footer") };
    const doc = document as any;
    doc.body.append(...Object.values(page));
    doc.getElementById = (id: string) => (id === "app" ? page.app : null);
    doc.querySelector = (selector: string) => ({ ".app-header": page.header, ".app-legend": page.legend })[selector] ?? null;
    const items = new Map<string, string>();
    (window as any).localStorage = { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => items.set(k, v), removeItem: (k: string) => items.delete(k) };
    vi.stubGlobal("location", { hash: "#/" });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(TETRA)));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    uninstallNetDom();
  });

  const start = async (): Promise<void> => {
    await import("../../src/main.js");
    await vi.waitFor(() => expect(textOf(find(page.app, ".status"))).not.toMatch(/…$/));
  };

  it("opens the first example filled and unrouted, with the header in working order", async () => {
    await start();
    expect(find(page.app, ".model-name").textContent).toBe("Tetrahedron");
    expect(find(page.app, ".route-title").textContent).toBe("Not routed yet");
    expect(client.route).not.toHaveBeenCalled();
    const buttons = descendants(page.header).filter((n) => n.tagName === "button").map((n) => n.textContent);
    expect(buttons).toEqual(["Simulate", "Electronics", "Examples"]);
    expect(textOf(page.legend)).toContain("PWR");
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
    const { loadDraft } = await import("../../src/model/design-io.js");
    expect(loadDraft((window as any).localStorage)?.name).toBe("Tetrahedron");
  });

  it("works without storage", async () => {
    Object.defineProperty(window, "localStorage", { get: () => { throw new Error("denied"); } });
    await start();
    expect(find(page.app, ".model-name").textContent).toBe("Tetrahedron");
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
    await expect(import("../../src/main.js")).rejects.toThrow(/Missing #app root/);
  });
});
