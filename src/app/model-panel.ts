import type { DesignState, TiledDesign } from "../design/design-store.js";
import { HistoryButtons, type HistoryHandlers } from "../editor/design-history.js";
import { button, capitalised, el, whenChanged } from "../ui/dom.js";
import { HINGE_COLOR, OPEN_COLOR, SEAM_COLOR } from "../viewer/net-shapes.js";

export interface ModelHandlers extends HistoryHandlers {
  openFile(file: File): void;
  save(): void;
}

/** The Model column: the file and the tiles it became */
export class ModelPanel {
  readonly element: HTMLElement;
  private readonly dropzone: HTMLButtonElement;
  private readonly status = el("p", { role: "status" });
  private readonly about: HTMLElement;
  private readonly name = el("strong", "model-name");
  private readonly facts = el("dl", "net-facts model-facts");
  private readonly notes = el("ul", "model-notes");
  private readonly history: HistoryButtons;

  /** File extensions without the dot */
  constructor(private readonly on: ModelHandlers, meshFormats: readonly string[], designFormats: readonly string[]) {
    this.history = new HistoryButtons(on);
    const file = el("input", { type: "file", accept: [...designFormats, ...meshFormats].map((format) => `.${format}`).join(","), hidden: true });
    file.addEventListener("change", () => {
      this.open(file.files);
      file.value = "";
    });
    this.dropzone = button("dropzone", "", () => file.click());
    this.dropzone.append(
      el("span", "dropzone-main", "Drop a model here"),
      el("span", "hint", `or click to choose: ${["fkld", ...meshFormats].join(", ").toUpperCase()}`),
    );
    this.takeDrops();
    this.about = el("div", "model-about", el("div", "model-name-row", this.name, button("de-button", "Save design", () => on.save())), this.notes, this.facts);
    const head = el("div", "model-head", el("h2", "", "Model"), this.history.element);
    this.element = el("section", "column convert-column", el("div", "panel", head, this.dropzone, file, this.status, this.about));
  }

  update(state: DesignState): void {
    const { current, busy, status } = state;
    this.status.textContent = busy ? `${busy}…` : status.msg;
    this.status.className = `status ${busy ? "is-busy" : status.kind}`;
    this.history.update(state);
    this.about.hidden = !current;
    if (current) this.showDesign(current);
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
    this.notes.replaceChildren(...notes.map((note) => el("li", "", capitalised(note))));
  });

  /** With the line it is drawn with on the net, if it is one */
  private fact(name: string, count: number, line = "", color = ""): void {
    const term = el("dt", "", el("span", "", name));
    if (line) term.prepend(el("i", { className: `net-swatch ${line}`, style: `--swatch: ${color}` }));
    this.facts.append(term, el("dd", "", String(count)));
  }

  private open(files: FileList | null | undefined): void {
    if (files?.[0]) this.on.openFile(files[0]);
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
      this.open(e.dataTransfer?.files);
    });
  }
}
