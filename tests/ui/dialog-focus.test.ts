import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { enterFocusScope } from "../../src/ui/dialog-focus.js";
import { installDom, type MockDocument, MockElement } from "../fixtures/mock-dom.js";
import { uninstallNetDom } from "../fixtures/net-dom.js";

let doc: MockDocument;
let dialog: MockElement, close: MockElement, input: MockElement, ok: MockElement, outside: MockElement, opener: MockElement;

beforeEach(() => {
  doc = installDom().document;
  [close, input, ok, outside, opener] = ["button", "input", "button", "button", "button"].map((tag) => new MockElement(tag)) as [MockElement, MockElement, MockElement, MockElement, MockElement];
  dialog = new MockElement("div");
  dialog.append(close, input, ok);
  opener.focus();
});
afterEach(uninstallNetDom);

const enter = (options?: { trap?: boolean; initial?: any }) => enterFocusScope(dialog as any, opener as any, options);

/** Presses a key and returns whether the dialog stopped it; a browser would otherwise move the focus itself */
function press(key: string, shiftKey = false): boolean {
  let stopped = false;
  doc.dispatch("keydown", { key, shiftKey, preventDefault: () => (stopped = true) });
  return stopped;
}

describe("enterFocusScope", () => {
  it("moves the focus to the first control that can take it, or the one it is told", () => {
    enter();
    expect(doc.activeElement).toBe(close);
    close.hidden = true;
    input.disabled = true;
    enter();
    expect(doc.activeElement).toBe(ok);
    input.disabled = false;
    enter({ initial: input });
    expect(doc.activeElement).toBe(input);
  });

  it("keeps Tab inside a dialog, both ways round, and out of the middle", () => {
    enter({ trap: true });
    for (const [from, shift, stopped, to] of [[ok, false, true, close], [close, true, true, ok], [input, false, false, input], [input, true, false, input], [outside, false, true, close], [outside, true, true, close]] as const) {
      from.focus();
      expect(press("Tab", shift)).toBe(stopped);
      expect(doc.activeElement).toBe(to);
    }
  });

  it("holds Tab still when there is nothing inside to focus", () => {
    enter({ trap: true });
    close.hidden = input.hidden = ok.hidden = true;
    expect(press("Tab")).toBe(true);
  });

  it("leaves the other keys to the dialog, Escape too", () => {
    enter({ trap: true });
    expect(press("Escape")).toBe(false);
    expect(press("Enter")).toBe(false);
  });

  it("does not trap Tab on a page", () => {
    enter();
    ok.focus();
    expect(press("Tab")).toBe(false);
  });

  it("gives the focus back and lets go of Tab", () => {
    const leave = enter({ trap: true });
    leave();
    expect(doc.activeElement).toBe(opener);
    expect(press("Tab")).toBe(false);
  });
});
