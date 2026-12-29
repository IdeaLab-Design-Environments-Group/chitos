import { el } from "../ui/dom.js";

const MIN_SHARE = 20;
const MAX_SHARE = 80;
const KEY_STEP = 5;

/** Two panes beside each other with a divider to drag. `start` is the left one's share, percent */
export function splitPanes(left: HTMLElement, right: HTMLElement, start = 50): HTMLElement {
  const root = el("div", "split");
  const divider = el("div", "split-divider");
  divider.tabIndex = 0;
  divider.title = "Drag to resize, double-click to reset";
  const attributes = { role: "separator", "aria-orientation": "vertical", "aria-label": "Width of the flat net", "aria-valuemin": MIN_SHARE, "aria-valuemax": MAX_SHARE };
  for (const [name, value] of Object.entries(attributes)) divider.setAttribute(name, String(value));
  root.append(left, divider, right);

  let share = start;
  const show = (percent: number): void => {
    share = Math.min(MAX_SHARE, Math.max(MIN_SHARE, percent));
    root.style.setProperty("--split", `${share}%`);
    divider.setAttribute("aria-valuenow", share.toFixed(0));
  };
  show(share);

  divider.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    divider.setPointerCapture(e.pointerId);
  });
  divider.addEventListener("pointermove", (e) => {
    if (!divider.hasPointerCapture(e.pointerId)) return;
    const { left: x, width } = root.getBoundingClientRect();
    show(((e.clientX - x) / width) * 100);
  });
  divider.addEventListener("dblclick", () => show(start));
  divider.addEventListener("keydown", (e) => {
    const step = { ArrowLeft: -KEY_STEP, ArrowRight: KEY_STEP }[e.key];
    if (step === undefined) return;
    e.preventDefault();
    show(share + step);
  });
  return root;
}
