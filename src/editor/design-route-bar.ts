import { cableLength, routeBlocker } from "../design/design-checks.js";
import { type DesignState, shownRoute } from "../design/design-store.js";
import type { RouteResult } from "../schema/route-result.js";
import { button, capitalised, lengthText, text } from "./design-dom.js";
import { el } from "../ui/dom.js";
import { padsLeftOut, type Verdict, verdictOf } from "./route-verdict.js";

export interface RouteHandlers {
  route(): void;
  /** Ends the routing, keeping the best result so far or going back to the last one */
  stopRouting(keepBest: boolean): void;
}

export interface RouteReport {
  tone: "" | "ok" | "warn" | "bad";
  title: string;
  detail: string;
  /** Why the router failed */
  problems: readonly string[];
  /** Text of the Route button, null while routing */
  action: string | null;
  blocked: boolean;
}

const VERDICTS: Readonly<Record<Verdict, { tone: RouteReport["tone"]; title: string; note: string }>> = {
  ok: { tone: "ok", title: "Routed", note: "routed" },
  incomplete: { tone: "warn", title: "Incomplete", note: "routing incomplete" },
  failed: { tone: "bad", title: "Routed, but the check failed", note: "check failed" },
};

function measures(result: RouteResult): string {
  const left = padsLeftOut(result);
  return `${left ? `${left} pads left out, ` : ""}${lengthText(cableLength(result))} of cable`;
}

/** Where the routing stands, in words */
export function routeReport(state: DesignState, now: number): RouteReport | null {
  const report = settledReport(state, now);
  if (!report || state.busy === null || state.routing) return report;
  return { ...report, detail: `${state.busy}…`, problems: [], blocked: true };
}

function settledReport(state: DesignState, now: number): RouteReport | null {
  const { current, routing, routed, routeError } = state;
  if (!current) return null;
  const say = (title: string, detail: string, rest: Partial<RouteReport> = {}): RouteReport =>
    ({ tone: "", title, detail, problems: [], action: "Route", blocked: false, ...rest });

  if (routing) {
    const best = routing.best ? `Best so far: ${measures(routing.best)}` : "Looking for a first solution";
    return say(`Routing, ${elapsedText(now - routing.startedAt)}`, best, { action: null });
  }
  const blocker = routeBlocker(current.design, current.tiles.faces);
  const shown = shownRoute(state);
  if (blocker) {
    return shown
      ? say("Out of date", blocker, { tone: "warn", action: "Route again", blocked: true })
      : say("Not routed yet", blocker, { blocked: true });
  }
  if (routeError) return say("Routing failed", "", { tone: "bad", problems: [routeError], action: "Try again" });
  if (!shown) return say("Not routed yet", "");
  if (shown.outOfDate) return say("Out of date", "The design changed after this routing.", { tone: "warn", action: "Route again" });

  const { title, tone } = VERDICTS[verdictOf(shown.result)];
  return say(title, `${measures(shown.result)}${routed?.stoppedEarly ? ", stopped early" : ""}`, { tone, action: "Route again" });
}

/** The circuit in a few words, for where it is not shown */
export function circuitNote(state: DesignState): string {
  const { current, routing, routeError } = state;
  const count = current?.design.parts.length ?? 0;
  if (count === 0) return "";
  const shown = shownRoute(state);
  const how = routing ? "routing"
    : routeError ? "routing failed"
    : !shown ? "not routed"
    : shown.outOfDate ? "routing out of date"
    : VERDICTS[verdictOf(shown.result)].note;
  return `${count} ${count === 1 ? "part" : "parts"}, ${how}`;
}

function elapsedText(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
}

/** One line on the routing with the buttons to start and stop it */
export class RouteBar {
  readonly element = el("div", "route-bar");
  private readonly title = el("strong", "route-title");
  private readonly detail = el("span", "route-detail");
  private readonly problems = el("ul", "route-problems");
  private readonly start: HTMLButtonElement;
  private readonly keep: HTMLButtonElement;
  private readonly cancel: HTMLButtonElement;
  private state: DesignState | null = null;
  private clock: ReturnType<typeof setInterval> | null = null;

  constructor(on: RouteHandlers, private readonly now: () => number = Date.now) {
    this.start = button("route-start", "Route", () => on.route());
    this.keep = button("de-button", "Stop and use best so far", () => on.stopRouting(true));
    this.cancel = button("de-button", "Cancel", () => on.stopRouting(false));
    const words = el("div", "route-words");
    words.append(this.title, this.detail);
    // the clock ticks in the title, so only the detail is read out
    this.detail.setAttribute("role", "status");
    const line = el("div", "route-line");
    line.append(words, this.keep, this.cancel, this.start);
    this.element.append(line, this.problems);
    this.element.hidden = true;
  }

  update(state: DesignState): void {
    this.state = state;
    if (state.routing && this.clock === null) this.clock = setInterval(() => this.show(), 1000);
    if (!state.routing && this.clock !== null) {
      clearInterval(this.clock);
      this.clock = null;
    }
    this.show();
  }

  private show(): void {
    const report = this.state && routeReport(this.state, this.now());
    this.element.hidden = !report;
    if (!report) return;
    const running = report.action === null;
    const focused = [this.start, this.keep, this.cancel].find((node) => node === document.activeElement);
    this.element.className = `route-bar${report.tone ? ` is-${report.tone}` : ""}${running ? " is-running" : ""}`;
    this.title.textContent = report.title;
    if (this.detail.textContent !== report.detail) this.detail.textContent = report.detail;
    this.problems.replaceChildren(...report.problems.map((problem) => text("li", "", capitalised(problem))));
    this.problems.hidden = report.problems.length === 0;
    this.start.hidden = running;
    this.start.textContent = report.action ?? "";
    this.start.disabled = report.blocked;
    this.start.classList.toggle("is-quiet", report.tone === "ok");
    this.keep.hidden = !running;
    this.keep.disabled = !this.state?.routing?.best;
    this.cancel.hidden = !running;
    if (focused?.hidden) (running ? this.cancel : this.start).focus();
  }
}
