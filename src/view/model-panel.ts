import type { DesignState, TiledDesign } from "../model/design-store.js";
import { button, capitalised, text, whenChanged } from "./design-dom.js";
import { HistoryButtons, type HistoryHandlers } from "./design-history.js";
import { el, heading } from "./dom.js";
import { HINGE_COLOR, OPEN_COLOR, SEAM_COLOR } from "./net-shapes.js";

export interface ModelHandlers extends HistoryHandlers {
  openFile(file: File): void;
  save(): void;
  setLongestEdge(mm: number): void;
  setMaxTiles(count: number): void;
}

/** The Model column: the file, its size and the tiles it became */
export class ModelPanel {
  readonly element = el("section", "column convert-column");
  private readonly dropzone: HTMLButtonElement;
  private readonly status = text("p", "status", "");
  private readonly about = el("div", "model-about");
  private readonly name = el("strong", "model-name");
  private readonly longestEdge: HTMLInputElement;
  private readonly maxTiles: HTMLInputElement;
  private readonly facts = el("dl", "derived-list model-facts") as HTMLDListElement;
  private readonly notes = el("ul", "model-notes");
  private readonly history: HistoryButtons;

  /** `meshFormats` are file extensions without the dot */
  constructor(private readonly on: ModelHandlers, meshFormats: readonly string[]) {
    this.history = new HistoryButtons(on);
    const head = el("div", "model-head");
    head.append(heading("h2", "Model"), this.history.element);
    this.status.setAttribute("role", "status");

    const file = el("input") as HTMLInputElement;
    file.type = "file";
    file.accept = [...meshFormats, "json"].map((format) => `.${format}`).join(",");
    file.hidden = true;
    file.addEventListener("change", () => {
      this.open(file.files?.[0]);
      file.value = "";
    });
    this.dropzone = button("dropzone", "", () => file.click());
    this.dropzone.append(
      text("span", "dropzone-main", "Drop a model here"),
      text("span", "hint", `or click to choose: ${meshFormats.join(", ").toUpperCase()}, or a saved design`),
    );
    this.takeDrops();

    this.longestEdge = this.numberInput((mm) => on.setLongestEdge(mm), "any");
    this.maxTiles = this.numberInput((count) => on.setMaxTiles(count), "1");
    const nameRow = el("div", "model-name-row");
    nameRow.append(this.name, button("de-button", "Save design", () => on.save()));
    const size = el("div", "model-size");
    size.append(this.field("Longest edge", this.longestEdge, "mm"), this.field("Maximum tiles", this.maxTiles));
    this.about.append(nameRow, size, this.facts, this.notes);

    const panel = el("div", "panel");
    panel.append(head, this.dropzone, file, this.status, this.about);
    this.element.append(panel);
  }

  update(state: DesignState): void {
    const { current, busy, status } = state;
    this.status.textContent = busy ? `${busy}…` : status.msg;
    this.status.className = busy || !status.kind ? "status" : `status ${status.kind}`;
    this.history.update(state);
    this.about.hidden = !current;
    if (!current) return;
    this.showDesign(current);
    // a refused size goes back to what it was
    if (!busy) this.showSize(current);
  }

  private readonly showDesign = whenChanged(({ design, tiles: { faces, joints, notes } }: TiledDesign) => {
    this.name.textContent = design.name;
    const hinges = joints.filter((j) => j.hinge).length;
    const open = faces.flatMap((f) => f.sides).filter((side) => side.kind === "boundary").length;
    this.facts.replaceChildren();
    this.fact("Tiles", faces.length);
    this.fact("Sheets", new Set(faces.map((f) => f.sheet)).size);
    this.fact("Joints", joints.length);
    if (hinges > 0) this.fact("Hinges", hinges, "is-line", HINGE_COLOR);
    if (hinges < joints.length) this.fact("Seams", joints.length - hinges, "is-dashed is-thin", SEAM_COLOR);
    if (open > 0) this.fact("Open edges", open, "is-line is-thin", OPEN_COLOR);
    this.notes.replaceChildren(...notes.map((note) => text("li", "", capitalised(note))));
  });

  /** With the line it is drawn with on the net, if it is one */
  private fact(name: string, count: number, line = "", color = ""): void {
    const term = el("dt");
    if (line) {
      const swatch = el("i", `net-swatch ${line}`);
      swatch.style.setProperty("--swatch", color);
      term.append(swatch);
    }
    term.append(text("span", "", name));
    this.facts.append(term, text("dd", "", String(count)));
  }

  private showSize({ design }: TiledDesign): void {
    for (const [input, value] of [[this.longestEdge, design.longestEdge], [this.maxTiles, design.maxTiles]] as const) {
      if (input !== document.activeElement || Number(input.value) !== value) input.value = String(value);
    }
  }

  private open(file: File | undefined): void {
    if (file) this.on.openFile(file);
  }

  /** The whole page takes a dropped file, so that a near miss does not navigate away */
  private takeDrops(): void {
    const highlight = (on: boolean): boolean => this.dropzone.classList.toggle("dragover", on);
    document.addEventListener("dragover", (e) => {
      e.preventDefault();
      highlight(true);
    });
    document.addEventListener("dragleave", (e) => {
      if (!e.relatedTarget) highlight(false);
    });
    document.addEventListener("drop", (e) => {
      e.preventDefault();
      highlight(false);
      this.open(e.dataTransfer?.files[0]);
    });
  }

  private numberInput(onChange: (value: number) => void, step: string): HTMLInputElement {
    const input = el("input", "de-number") as HTMLInputElement;
    input.type = "number";
    input.min = "1";
    input.step = step;
    input.addEventListener("change", () => onChange(input.value.trim() === "" ? Number.NaN : Number(input.value)));
    return input;
  }

  private field(name: string, input: HTMLInputElement, unit = ""): HTMLElement {
    const label = el("label", "model-field");
    const row = el("span", "model-field-row");
    row.append(input, text("span", "model-unit", unit));
    label.append(text("span", "", name), row);
    return label;
  }
}
