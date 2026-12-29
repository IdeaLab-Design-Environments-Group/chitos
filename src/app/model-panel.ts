import type { DesignState, TiledDesign } from "../design/design-store.js";
import { button, capitalised, text, whenChanged } from "../editor/design-dom.js";
import { HistoryButtons, type HistoryHandlers } from "../editor/design-history.js";
import { el, heading } from "../ui/dom.js";
import { HINGE_COLOR, OPEN_COLOR, SEAM_COLOR } from "../viewer/net-shapes.js";

export interface ModelHandlers extends HistoryHandlers {
  openFile(file: File): void;
  save(): void;
}

/** The Model column: the file and the tiles it became */
export class ModelPanel {
  readonly element = el("section", "column convert-column");
  private readonly dropzone: HTMLButtonElement;
  private readonly status = text("p", "status", "");
  private readonly about = el("div", "model-about");
  private readonly name = el("strong", "model-name");
  private readonly facts = el("dl", "derived-list model-facts") as HTMLDListElement;
  private readonly notes = el("ul", "model-notes");
  private readonly history: HistoryButtons;

  /** File extensions without the dot */
  constructor(private readonly on: ModelHandlers, meshFormats: readonly string[], designFormats: readonly string[]) {
    this.history = new HistoryButtons(on);
    const head = el("div", "model-head");
    head.append(heading("h2", "Model"), this.history.element);
    this.status.setAttribute("role", "status");

    const file = el("input") as HTMLInputElement;
    file.type = "file";
    file.accept = [...designFormats, ...meshFormats].map((format) => `.${format}`).join(",");
    file.hidden = true;
    file.addEventListener("change", () => {
      this.open(file.files?.[0]);
      file.value = "";
    });
    this.dropzone = button("dropzone", "", () => file.click());
    this.dropzone.append(
      text("span", "dropzone-main", "Drop a model here"),
      text("span", "hint", `or click to choose: ${["fkld", ...meshFormats].join(", ").toUpperCase()}`),
    );
    this.takeDrops();

    const nameRow = el("div", "model-name-row");
    nameRow.append(this.name, button("de-button", "Save design", () => on.save()));
    this.about.append(nameRow, this.notes, this.facts);

    const panel = el("div", "panel");
    panel.append(head, this.dropzone, file, this.status, this.about);
    this.element.append(panel);
  }

  update(state: DesignState): void {
    const { current, busy, status } = state;
    this.status.textContent = busy ? `${busy}…` : status.msg;
    this.status.className = busy ? "status is-busy" : `status ${status.kind}`;
    this.history.update(state);
    this.about.hidden = !current;
    if (!current) return;
    this.showDesign(current);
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
}
