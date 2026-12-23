import type { DesignState, TiledDesign } from "../model/design-store.js";
import { button, capitalised, text, whenChanged } from "./design-dom.js";
import { HistoryButtons, type HistoryHandlers } from "./design-history.js";
import { el, heading, renderDefinitionList } from "./dom.js";
import { type JointHandlers, JointList } from "./joint-list.js";

export interface ModelHandlers extends JointHandlers, HistoryHandlers {
  openFile(file: File): void;
  save(): void;
  setLongestEdge(mm: number): void;
  setMaxTiles(count: number): void;
}

/** The Model column: the file, its size, and the tiles and joints it became */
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
  private readonly joints: JointList;
  private readonly history: HistoryButtons;

  /** `meshFormats` are file extensions without the dot */
  constructor(private readonly on: ModelHandlers, meshFormats: readonly string[]) {
    this.history = new HistoryButtons(on);
    this.joints = new JointList(on);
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
    this.about.append(nameRow, size, this.facts, this.notes, heading("h3", "Joints"), this.joints.element);

    const panel = el("div", "panel");
    panel.append(head, this.dropzone, file, this.status, this.about);
    this.element.append(panel);
  }

  update(state: DesignState): void {
    const { current, busy, status, joint } = state;
    this.status.textContent = busy ? `${busy}…` : status.msg;
    this.status.className = busy || !status.kind ? "status" : `status ${status.kind}`;
    this.history.update(state);
    this.about.hidden = !current;
    if (!current) return;
    this.showDesign(current);
    this.showJoints(current, joint);
    // a refused size goes back to what it was
    if (!busy) this.showSize(current);
  }

  private readonly showDesign = whenChanged(({ design, tiles: { faces, joints, notes } }: TiledDesign) => {
    this.name.textContent = design.name;
    const sheets = new Set(faces.map((f) => f.sheet)).size;
    const hinges = joints.filter((j) => j.hinge).length;
    renderDefinitionList(this.facts, [
      ["Tiles", String(faces.length)],
      ["Sheets", String(sheets)],
      ["Joints", joints.length === 0 ? "0" : `${joints.length} (${hinges} hinged, ${joints.length - hinges} seams)`],
    ]);
    this.notes.replaceChildren(...notes.map((note) => text("li", "", capitalised(note))));
  });

  private readonly showJoints = whenChanged((current: TiledDesign, selected: number | null) => this.joints.update(current, selected));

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
