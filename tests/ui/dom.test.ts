import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { el, iconButton, whenChanged } from "../../src/ui/dom.js";
import { installResizableLayout } from "../../src/ui/layout.js";
import { currentRoute } from "../../src/ui/page.js";
import { installDom, MockElement } from "../fixtures/mock-dom.js";
import { uninstallNetDom } from "../fixtures/net-dom.js";

beforeEach(() => void installDom());
afterEach(() => {
  vi.unstubAllGlobals();
  uninstallNetDom();
});

describe("el", () => {
  it("takes a class, or properties and attributes, and what is inside", () => {
    expect(el("section", "panel").className).toBe("panel");
    const child = el("i");
    const node = el("input", { className: "a", type: "color", role: "status", "aria-label": "Colour", "data-key": "x", style: "--net: red" }, child, "words") as any;
    expect(node).toMatchObject({ type: "color", children: [child], textContent: "words" });
    expect(node.attributes).toEqual({ class: "a", role: "status", "aria-label": "Colour", "data-key": "x", style: "--net: red" });
  });

  it("names a button that shows only a drawing", () => {
    const node = iconButton("de-sign", "add", "Add a net", () => {});
    expect(node.title).toBe("Add a net");
    expect(node.getAttribute("aria-label")).toBe("Add a net");
  });
});

it("whenChanged runs only for other arguments", () => {
  const draw = vi.fn();
  const maybe = whenChanged(draw);
  for (const args of [[1, "a"], [1, "a"], [1, "b"], [Number.NaN, "b"], [Number.NaN, "b"]]) maybe(...args);
  expect(draw.mock.calls).toEqual([[1, "a"], [1, "b"], [Number.NaN, "b"]]);
});

it("currentRoute reads the page out of the address, and nothing as the model page", () => {
  for (const [hash, route] of [["#/electronics", "electronics"], ["#examples", "examples"], ["", ""], ["#", ""], ["#/", ""]]) {
    vi.stubGlobal("location", { hash });
    expect(currentRoute()).toBe(route);
  }
});

describe("installResizableLayout", () => {
  const setup = () => {
    const [grid, column, next] = [new MockElement("main"), new MockElement("section"), new MockElement("section")];
    grid.append(column, next);
    column.getBoundingClientRect = () => ({ width: 330 });
    installResizableLayout(grid as any, column as any, next as any);
    const gutter = grid.children[1]!;
    const drag = (from: number, to: number, target = gutter): string => {
      gutter.hasPointerCapture = () => false;
      gutter.setPointerCapture = () => (gutter.hasPointerCapture = () => true);
      gutter.dispatch("pointerdown", { clientX: from, target, pointerId: 1, preventDefault() {} });
      gutter.dispatch("pointermove", { clientX: to, pointerId: 1 });
      return grid.style["--app-col1"];
    };
    return { grid, gutter, chevron: gutter.children[0]!, drag };
  };

  it("resizes the column within its limits and resets it on a double click", () => {
    const { grid, gutter, drag } = setup();
    expect(drag(400, 450)).toBe("380px");
    expect(drag(400, 2000)).toBe("560px");
    expect(drag(400, 0)).toBe("220px");
    gutter.dispatch("dblclick");
    expect(grid.style["--app-col1"]).toBe("330px");
  });

  it("hides the column with the chevron, which does not drag", () => {
    const { grid, chevron, drag } = setup();
    expect(drag(400, 450, chevron)).toBeUndefined();
    chevron.click();
    expect(grid.classList.contains("left-collapsed")).toBe(true);
    expect(chevron.getAttribute("aria-label")).toBe("Show panel");
    expect(drag(400, 450)).toBeUndefined();
    chevron.click();
    expect(grid.classList.contains("left-collapsed")).toBe(false);
    expect(chevron.textContent).toBe("‹");
  });
});
