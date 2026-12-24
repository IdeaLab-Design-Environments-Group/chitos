import { type ExportFile, exportFiles, type ExportSource } from "../model/export-files.js";
import { enterFocusScope } from "./dialog-focus.js";
import { downloadBlob, el } from "./dom.js";
import { padsLeftOut, type Verdict, verdictOf } from "./route-verdict.js";

export interface DesignExportState extends ExportSource {
  /** The design changed after it was routed */
  stale?: boolean;
}

/** Browsers drop downloads that start in the same instant */
const DOWNLOAD_GAP_MS = 250;

function button(className: string, text: string, onClick: () => void): HTMLButtonElement {
  const node = el("button", className) as HTMLButtonElement;
  node.type = "button";
  node.textContent = text;
  node.addEventListener("click", onClick);
  return node;
}

function line(className: string, text: string): HTMLElement {
  const node = el("p", className);
  node.textContent = text;
  return node;
}

function warningsFor({ scene: { result }, stale }: DesignExportState): string[] {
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
  private readonly trigger = button("sim-trigger", "Export", () => this.open());
  private readonly overlay = el("div", "sim-overlay");
  private readonly warnings = el("div", "export-warnings");
  private readonly list = el("div", "file-list");
  private readonly status = el("span", "sim-status");
  private state: DesignExportState | null = null;
  private files: ExportFile[] = [];
  private leaveFocus: (() => void) | null = null;

  constructor() {
    this.trigger.disabled = true;
    this.overlay.hidden = true;
    this.status.setAttribute("role", "status");
    const dialog = el("div", "sim-modal export-modal design-export");
    for (const [name, value] of [["role", "dialog"], ["aria-modal", "true"], ["aria-label", "Export"]] as const) dialog.setAttribute(name, value);
    const header = el("header", "sim-modal-header");
    const title = el("span", "sim-modal-title");
    title.textContent = "Export";
    const cross = button("sim-modal-close", "×", () => this.close());
    cross.setAttribute("aria-label", "close");
    header.append(title, cross);
    const content = el("div", "sim-modal-body");
    content.append(this.warnings, this.list);
    const footer = el("footer", "sim-modal-footer");
    footer.append(this.status, button("export-trigger", "Download all", () => this.saveAll()));
    dialog.append(header, content, footer);
    this.overlay.append(dialog);
    document.body.appendChild(this.overlay);
    this.overlay.addEventListener("click", (e) => {
      if (e.target === this.overlay) this.close();
    });
    document.addEventListener("keydown", (e) => {
      if (!this.overlay.hidden && e.key === "Escape") this.close();
    });
  }

  mountTrigger(host: HTMLElement): void {
    host.appendChild(this.trigger);
  }

  /** Null while there is no design */
  update(state: DesignExportState | null): void {
    this.state = state;
    this.trigger.disabled = state === null;
    if (!state) this.close();
    else if (!this.overlay.hidden) this.render();
  }

  open(): void {
    if (!this.state) return;
    this.render();
    this.overlay.hidden = false;
    this.leaveFocus ??= enterFocusScope(this.overlay, this.trigger, { trap: true });
  }

  close(): void {
    this.overlay.hidden = true;
    this.leaveFocus?.();
    this.leaveFocus = null;
  }

  private render(): void {
    const { state } = this;
    if (!state) return;
    this.files = exportFiles(state);
    this.status.textContent = "";
    this.warnings.replaceChildren(...warningsFor(state).map((text) => line("export-warning", text)));
    this.list.replaceChildren(...this.files.map((file) => this.row(file)));
  }

  private row(file: ExportFile): HTMLElement {
    const row = el("div", "file-row");
    const text = el("div", "file-text");
    text.append(line("file-title", file.title), line("file-about", file.about));
    if (file.blocked) text.append(line("file-blocked", file.blocked));
    const save = button("sim-trigger file-download", "Download", () => this.save(file));
    save.setAttribute("aria-label", `Download ${file.filename}`);
    save.title = file.filename;
    save.disabled = file.blocked !== undefined;
    row.append(text, save);
    return row;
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
