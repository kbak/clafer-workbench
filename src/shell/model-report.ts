import type { RuntimeModelReport } from "../sessions/contract.ts";
import type { RunView } from "../workspace/workspace.ts";

export function modelReportSummary(report: RuntimeModelReport): string {
  return `${report.outcome === "complete" ? "Clafer Model captured" : "Clafer Model incomplete · " + report.outcome} · bounds ${report.boundsRevision}${report.bounds?.traceLength === undefined ? "" : ` · max trace length ${report.bounds.traceLength ?? "unknown"}`}${report.message ? ` · ${report.message}` : ""}`;
}

// [impl->req~runtime-model~1]
export class RuntimeModelPanel {
  readonly element = document.createElement("div");
  #run: RunView;
  #selected = -1;
  #follow = true;
  #rendered: string | undefined;
  readonly #download: (text: string, name: string, type?: string) => void;
  constructor(run: RunView, download: (text: string, name: string, type?: string) => void) {
    this.#run = run; this.#download = download; this.element.className = "solution-panel runtime-model-panel";
    this.element.innerHTML = `<div class="solution-tools"><label>Retained report <select class="model-report-choice" aria-label="Retained Clafer Model report"></select></label><span class="spacer"></span><button class="model-report-download">Text ↓</button><button class="model-errors-download">Errors ↓</button></div><p class="model-report-context" role="status"></p><p class="model-report-note">Native source lines, scopes and unsat markings. Missing unsat markings do not establish feasibility.</p><div class="solution-content model-report-content" tabindex="0" aria-label="Captured Clafer Model report"><pre class="model-report-text"></pre><pre class="model-report-errors" hidden></pre></div>`;
    this.get<HTMLSelectElement>(".model-report-choice").onchange = event => { this.#selected = Number((event.target as HTMLSelectElement).value); this.#follow = false; this.render(); };
    for (const [selector, stream] of [[".model-report-download", "stdout"], [".model-errors-download", "stderr"]] as const) {
      this.get<HTMLButtonElement>(selector).onclick = () => {
        const report = this.#run.session?.modelReports?.[this.#selected]; if (!report) return;
        this.#download(report[stream], `${this.#run.source.entry.split("/").at(-1)!.replace(/\.cfr$/u, "")}.clafer-model.${this.#selected + 1}.${stream}.txt`, "text/plain;charset=utf-8");
      };
    }
    this.render();
  }
  private get<T extends HTMLElement = HTMLElement>(selector: string): T { return this.element.querySelector<T>(selector)!; }
  followLatest(): void { this.#follow = true; this.render(); }
  update(run: RunView): void {
    if (run.ticket.operationId !== this.#run.ticket.operationId) throw new Error("Model report belongs to another run");
    this.#run = run; this.render();
  }
  private render(): void {
    const reports = this.#run.session?.modelReports ?? [], snapshot = this.#run.session?.snapshot;
    if (this.#follow) this.#selected = reports.length - 1;
    const report = reports[this.#selected], chooser = this.get<HTMLSelectElement>(".model-report-choice");
    if (chooser.options.length !== reports.length) {
      chooser.replaceChildren();
      reports.forEach((item, index) => { const option = document.createElement("option"); option.value = String(index); option.textContent = `${index + 1} · bounds ${item.boundsRevision} · ${item.outcome}`; chooser.append(option); });
    }
    chooser.value = String(this.#selected); chooser.disabled = !reports.length;
    const running = snapshot?.request.action.kind === "clafer-model" && snapshot.request.status === "running";
    const changed = report && report.boundsRevision !== snapshot?.generation.boundsRevision;
    this.get(".model-report-context").textContent = `${running ? "Reading the loaded Clafer Model… Earlier reports remain available. " : ""}${report ? modelReportSummary(report) + (changed ? " · session bounds have since changed" : "") : "Use Clafer Model to inspect the loaded Alloy session. Compiler exports remain in Compiler."}`;
    this.get<HTMLButtonElement>(".model-report-download").disabled = !report?.stdout;
    this.get<HTMLButtonElement>(".model-errors-download").disabled = !report?.stderr;
    if (report?.requestId === this.#rendered) return; this.#rendered = report?.requestId;
    this.get(".model-report-text").textContent = report?.stdout ?? "";
    this.get(".model-report-errors").textContent = report?.stderr ?? "";
    this.get(".model-report-errors").hidden = !report?.stderr;
    this.get(".model-report-content").scrollTop = 0;
  }
}
