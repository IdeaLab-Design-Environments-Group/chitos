import { button, el } from "./dom.js";

const WIDTH = 330;
const MIN_WIDTH = 220;
const MAX_WIDTH = 560;

/** Puts a gutter between the first column of the grid and the next: drag it to resize the column, click its chevron to hide it */
export function installResizableLayout(grid: HTMLElement, column: HTMLElement, next: HTMLElement): void {
  const setWidth = (px: number): void => grid.style.setProperty("--app-col1", `${Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, px))}px`);
  const collapsed = (): boolean => grid.classList.contains("left-collapsed");

  const chevron = button("col-collapse", "‹", () => {
    grid.classList.toggle("left-collapsed");
    chevron.textContent = collapsed() ? "›" : "‹";
    chevron.title = collapsed() ? "Show panel" : "Hide panel";
    chevron.setAttribute("aria-label", chevron.title);
  });
  chevron.title = "hide panel";
  chevron.setAttribute("aria-label", "Hide panel");
  const gutter = el("div", { className: "col-resizer", role: "separator", "aria-orientation": "vertical", title: "drag to resize · double-click to reset" }, chevron);
  next.before(gutter);

  let left = 0;
  gutter.addEventListener("pointerdown", (e) => {
    if (e.target === chevron || collapsed()) return;
    e.preventDefault();
    left = e.clientX - column.getBoundingClientRect().width;
    gutter.setPointerCapture(e.pointerId);
    gutter.classList.add("dragging");
  });
  gutter.addEventListener("pointermove", (e) => {
    if (gutter.hasPointerCapture(e.pointerId)) setWidth(e.clientX - left);
  });
  gutter.addEventListener("lostpointercapture", () => gutter.classList.remove("dragging"));
  gutter.addEventListener("dblclick", () => {
    if (!collapsed()) setWidth(WIDTH);
  });
}
