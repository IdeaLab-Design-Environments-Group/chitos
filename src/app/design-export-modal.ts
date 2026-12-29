import { type ExportFile, exportFiles, type ExportSource } from "../fabrication/export-files.js";
import { padsLeftOut, type Verdict, verdictOf } from "../editor/route-verdict.js";
import { Dialog } from "../ui/dialog.js";
import { button, downloadBlob, el } from "../ui/dom.js";

/** Browsers drop downloads that start in the same instant */
const DOWNLOAD_GAP_MS = 250;

function warningsFor({ scene: { result }, stale }: ExportSource): string[] {
  if (!result) return [];
  const { shorts, messages } = result.verification;
  const unfit: Record<Verdict, string[]> = {
    ok: [],
    incomplete: [`This routing is incomplete: ${padsLeftOut(result)} pads left out, so the object will not work as it is. Electronics says why.`],
    failed: [["This routing did not pass its check, so the object will not work as it is.", ...shorts, ...messages].join(" ")],
  };
  return [
    ...(stale ? ["The design changed since it was routed. Route it again before you build from these files."] : []),
    ...unfit[verdictOf(result)],
  ];
}

export class DesignExportModal {
  readonly dialog: Dialog;
  private readonly warnings = el("div");
  private readonly list = el("div");
  private readonly status = el("span", { className: "sim-status", role: "status" });
  private state: ExportSource | null = null;
  private files: ExportFile[] = [];

  constructor() {
    const footer = el("footer", "sim-modal-footer", this.status, button("export-trigger", "Download all", () => this.saveAll()));
    this.dialog = new Dialog("Export", "export-modal", [el("div", "sim-modal-body", this.warnings, this.list), footer], () => this.render(), undefined, "click");
  }

  /** Null while there is no design */
  update(state: ExportSource | null): void {
    this.state = state;
    this.dialog.trigger.disabled = state === null;
    if (!state) this.dialog.close();
    else if (this.dialog.isOpen) this.render();
  }

  private render(): void {
    if (!this.state) return;
    this.files = exportFiles(this.state);
    this.status.textContent = "";
    this.warnings.replaceChildren(...warningsFor(this.state).map((text) => el("p", "export-warning", text)));
    this.list.replaceChildren(...this.files.map((file) => this.row(file)));
  }

  private row(file: ExportFile): HTMLElement {
    const save = button("sim-trigger file-download", "Download", () => this.save(file));
    save.setAttribute("aria-label", `Download ${file.filename}`);
    save.title = file.filename;
    save.disabled = file.blocked !== undefined;
    const text = el("div", "file-text", el("p", "file-title", file.title), el("p", "file-about", file.about));
    if (file.blocked) text.append(el("p", "file-blocked", file.blocked));
    return el("div", "file-row", text, save);
  }

  private save(file: ExportFile): boolean {
    try {
      downloadBlob(file.filename, new Blob([file.content() as BlobPart], { type: file.type }));
      this.status.textContent = `Saved ${file.filename}.`;
      return true;
    } catch (error) {
      this.status.textContent = `Could not make ${file.filename}: ${error instanceof Error ? error.message : String(error)}`;
      return false;
    }
  }

  private saveAll(): void {
    const files = this.files.filter((f) => !f.blocked);
    const failed: string[] = [];
    files.forEach((file, i) => setTimeout(() => {
      if (!this.save(file)) failed.push(file.filename);
      if (i === files.length - 1) this.status.textContent = failed.length > 0 ? `Could not make ${failed.join(", ")}.` : `Saved ${files.length} files.`;
    }, i * DOWNLOAD_GAP_MS));
  }
}
