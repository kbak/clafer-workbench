import { analysisContext, analysisRecords } from "../results/analysis.ts";
import type { SessionAction } from "../sessions/contract.ts";
import type { RunView } from "../workspace/workspace.ts";
import type { NativeClient } from "../client/native-client.ts";
import type { SolutionRecord } from "../toolchain/contract.ts";
import type { SolutionViewRequest, SolutionViews, SolutionViewArtifacts } from "../results/views.ts";
import { previewDocument } from "./compiler-view.ts";

interface Actions {
  readonly client: NativeClient;
  readonly command: (action: SessionAction, run: RunView) => Promise<void>;
  readonly download: (text: string, name: string, type?: string) => void;
}
function sameRecord(a: SolutionRecord | null, b: SolutionRecord | null): boolean { return a === null ? b === null : !!b && a.kind === b.kind && a.json === b.json; }
function accepted(response: SolutionViews, request: SolutionViewRequest): boolean {
  const expected = request.association, actual = response?.association;
  if (!actual || actual.closureDigest !== expected.closureDigest || response.ordinal !== request.ordinal || !sameRecord(response.record, request.record) || !sameRecord(response.previous, request.previous)) return false;
  for (const key of ["runId", "documentId", "revision", "sourceDigest", "toolchainRevision"] as const) if (actual.identity?.[key] !== expected.identity[key]) return false;
  for (const view of [response.full, response.diff]) if (!view || typeof view.text !== "string" || typeof view.dot !== "string" || (view.svg !== null && typeof view.svg !== "string") || (view.previewError !== null && typeof view.previewError !== "string")) return false;
  return true;
}

// [impl->req~ide-views~1]
export class SolutionPanel {
  readonly element = document.createElement("div");
  readonly #actions: Actions;
  readonly #cache = new Map<number, SolutionViews>();
  readonly #errors = new Map<number, string>();
  #run: RunView;
  #selected = 0;
  #follow = true;
  #view: "text" | "graph" = "text";
  #diff = true;
  #pending: { controller: AbortController; ordinal: number } | null = null;
  #key = "";
  #temporalAllowed = false;
  #actionPending = false;
  #actionError = "";
  #stateDraft: string | null = null;
  #lengthDraft: string | null = null;
  constructor(run: RunView, actions: Actions) {
    this.#run = run; this.#actions = actions;
    this.element.className = "solution-panel";
    this.element.innerHTML = `<div class="solution-tools"><button class="solution-previous" aria-label="Previous retained solution">‹</button><label>Solution <input class="solution-index" aria-label="Retained solution number" type="number" min="1" value="1"></label><span class="solution-total"></span><button class="solution-next" aria-label="Next retained solution">›</button><label><input class="solution-follow" type="checkbox" checked>Follow latest</label><span class="spacer"></span><button class="solution-text-download">Text ↓</button><button class="solution-dot-download">DOT ↓</button><button class="solution-svg-download">SVG ↓</button></div>
<div class="solution-temporal" hidden><div class="solution-temporal-tools"><label class="trace-state-label">State <input class="trace-state" aria-label="Fork state (zero-based)" type="number" min="0" value="1"></label><button class="trace-fork" title="Keep the prefix before the selected zero-based state and request another trace">Fork</button><button class="trace-config" title="Request a trace with another time-invariant configuration">Next configuration</button><button class="trace-active" hidden>Return to active trace</button><span class="spacer"></span><label>Max trace length <input class="trace-length" aria-label="Maximum trace length" type="number" min="1"></label><button class="trace-set">Set length</button></div><div class="trace-status" role="status"></div></div>
<div class="solution-info"><span class="solution-context"></span><span class="spacer"></span><button class="solution-cancel" hidden>Cancel render</button><button class="solution-retry" hidden>Retry view</button></div><div class="solution-content" tabindex="0" aria-label="Retained solution view"></div>`;
    this.get<HTMLButtonElement>(".trace-active").onclick = () => {
      const target = this.#run.session?.snapshot?.generation.currentTrace;
      if (target) this.select(target.ordinal - 1);
    };
    this.get<HTMLInputElement>(".trace-state").oninput = event => {
      const raw = (event.target as HTMLInputElement).value;
      this.#stateDraft = raw === "" ? null : raw;
      this.renderTemporal();
    };
    this.get<HTMLInputElement>(".trace-state").addEventListener("keydown", event => {
      if (event.key === "Enter") { event.preventDefault(); this.get<HTMLButtonElement>(".trace-fork").click(); }
    });
    this.get<HTMLInputElement>(".trace-length").oninput = event => { this.#lengthDraft = (event.target as HTMLInputElement).value; this.renderTemporal(); };
    this.get<HTMLInputElement>(".trace-length").addEventListener("keydown", event => {
      if (event.key === "Enter") { event.preventDefault(); this.get<HTMLButtonElement>(".trace-set").click(); }
    });
    for (const kind of ["fork", "next-configuration", "trace-length"] as const) {
      this.get<HTMLButtonElement>(kind === "fork" ? ".trace-fork" : kind === "next-configuration" ? ".trace-config" : ".trace-set").onclick = () => { void this.temporalAction(kind); };
    }
    this.get<HTMLButtonElement>(".solution-previous").onclick = () => this.select(this.#selected - 1);
    this.get<HTMLButtonElement>(".solution-next").onclick = () => this.select(this.#selected + 1);
    this.get<HTMLInputElement>(".solution-index").onchange = event => {
      const n = (event.target as HTMLInputElement).valueAsNumber; if (Number.isSafeInteger(n)) this.select(n - 1); else this.render();
    };
    this.get<HTMLInputElement>(".solution-follow").onchange = event => {
      this.#follow = (event.target as HTMLInputElement).checked;
      if (this.#follow) { this.#selected = Math.max(0, this.records().length - 1); this.abort(); }
      this.render(); this.load();
    };
    this.get<HTMLButtonElement>(".solution-cancel").onclick = () => { this.#errors.set(this.#selected, "Rendering cancelled. Raw Results remain available."); this.abort(); this.render(); };
    this.get<HTMLButtonElement>(".solution-retry").onclick = () => { this.#errors.delete(this.#selected); this.render(); this.load(); };
    for (const type of ["text", "dot", "svg"] as const) this.get<HTMLButtonElement>(`.solution-${type}-download`).onclick = () => {
      const value = this.artifact()?.[type]; if (typeof value !== "string") return;
      const record = this.records()[this.#selected]!, name = `${this.#run.source.entry.split("/").at(-1)!.replace(/\.cfr$/iu, "")}.${record.kind}.${this.#selected + 1}.${this.#diff ? "diff" : "full"}.${type === "text" ? "txt" : type}`;
      this.#actions.download(value, name, type === "svg" ? "image/svg+xml" : type === "dot" ? "text/vnd.graphviz" : "text/plain;charset=utf-8");
    };
  }
  private get<T extends HTMLElement = HTMLElement>(selector: string): T { return this.element.querySelector<T>(selector)!; }
  private records(): readonly SolutionRecord[] { return analysisRecords(this.#run); }
  private artifact(): SolutionViewArtifacts | undefined { const views = this.#cache.get(this.#selected); return this.#diff ? views?.diff : views?.full; }
  private abort(): void { this.#pending?.controller.abort(); this.#pending = null; }
  deactivate(): void { this.abort(); }
  update(run: RunView, view: "text" | "graph", diff: boolean, temporalAllowed = false): void {
    if (run.ticket.operationId !== this.#run.ticket.operationId) throw new Error("Solution view belongs to a different run");
    this.#run = run; this.#view = view; this.#diff = diff; this.#temporalAllowed = temporalAllowed;
    const selected = this.#follow ? Math.max(0, this.records().length - 1) : this.#selected;
    if (selected !== this.#selected) { this.#selected = selected; this.abort(); }
    this.render(); this.load();
  }
  selectOrdinal(ordinal: number): void { this.select(ordinal - 1); }
  private select(index: number): void {
    this.#follow = false; this.#selected = Math.max(0, Math.min(index, this.records().length - 1)); this.abort(); this.get<HTMLInputElement>(".solution-index").value = String(this.#selected + 1); this.render(); this.load();
  }
  // [impl->req~temporal-dock~1]
  private temporalState() {
    const session = this.#run.session, snapshot = session?.snapshot, generation = snapshot?.generation;
    const current = generation?.currentTrace;
    const selected = session?.records[this.#selected];
    const temporal = this.#run.ticket.tool === "ide" && (generation?.bounds?.traceLength !== undefined || generation?.temporal === true || selected?.record.kind === "trace");
    const ready = temporal && this.#temporalAllowed && session?.connection === "connected" && snapshot?.state === "ready" && !this.#actionPending;
    const active = !!current && selected?.record.kind === "trace" && current.ordinal === this.#selected + 1 && current.boundsRevision === generation?.boundsRevision && selected.boundsRevision === current.boundsRevision;
    return { generation, current, selected, temporal, ready, active };
  }
  private renderTemporal(): void {
    const { generation, current, selected, temporal, ready, active } = this.temporalState();
    this.get(".solution-temporal").hidden = !temporal;
    if (!temporal) return;
    const state = this.get<HTMLInputElement>(".trace-state"), length = this.get<HTMLInputElement>(".trace-length");
    const hasTrace = selected?.record.kind === "trace" || !!current;
    for (const selector of [".trace-state-label", ".trace-fork", ".trace-config"]) this.get(selector).hidden = !hasTrace;
    const bound = generation?.bounds?.traceLength;
    const maxFork = current
      ? generation?.backend === "alloy"
        ? Math.min(current.states, Math.max(1, bound ?? current.states) - 1)
        : current.states - 1
      : 0;
    state.disabled = !ready || !active; state.max = String(Math.max(0, maxFork));
    if (document.activeElement !== state) {
      state.value = this.#stateDraft ?? String(Math.min(1, Math.max(0, maxFork)));
    }
    this.get<HTMLButtonElement>(".trace-fork").disabled = !ready || !active || !state.validity.valid || !Number.isSafeInteger(state.valueAsNumber);
    this.get<HTMLButtonElement>(".trace-config").disabled = !ready || !active;
    this.get<HTMLButtonElement>(".trace-active").hidden = !current || active;
    if (document.activeElement !== length) length.value = this.#lengthDraft ?? (bound == null ? "" : String(bound));
    length.disabled = !ready; length.max = generation?.backend === "z3" ? "1000" : "2147483647";
    this.get<HTMLButtonElement>(".trace-set").disabled = !ready || !length.validity.valid || !Number.isSafeInteger(length.valueAsNumber);
    const context = active ? `Active trace ${current!.ordinal} · states 0–${current!.states - 1} · loop to ${current!.loop}`
      : current ? `Inspecting a retained result. Fork and Next configuration use active trace ${current.ordinal}.`
      : selected?.record.kind === "instance" ? "The native solver returned an instance without trace states."
      : "No active trace in the current bounds. Use Next to request one.";
    this.get(".trace-status").textContent = this.#actionError || `${context}${bound == null ? " · trace bound unavailable" : ` · current maximum ${bound}`}`;
  }
  private async temporalAction(kind: "fork" | "next-configuration" | "trace-length"): Promise<void> {
    const { ready, active, current } = this.temporalState();
    if (!ready || (kind !== "trace-length" && !active)) return;
    const field = this.get<HTMLInputElement>(kind === "trace-length" ? ".trace-length" : ".trace-state");
    if (kind !== "next-configuration" && (!field.validity.valid || !Number.isSafeInteger(field.valueAsNumber))) return;
    const action: SessionAction = kind === "trace-length" ? { kind, value: field.valueAsNumber }
      : kind === "fork" ? { kind, state: field.valueAsNumber, ordinal: current!.ordinal, boundsRevision: current!.boundsRevision }
      : { kind, ordinal: current!.ordinal, boundsRevision: current!.boundsRevision };
    const captured = this.#run;
    this.#actionError = ""; this.#actionPending = true;
    if (kind !== "trace-length") this.#follow = true;
    this.render();
    try { await this.#actions.command(action, captured); if (kind === "trace-length") this.#lengthDraft = null; }
    catch (error) { this.#actionError = error instanceof Error ? error.message : String(error); }
    finally { this.#actionPending = false; this.render(); }
  }
  private request(): SolutionViewRequest | null {
    const records = this.records(), record = records[this.#selected]; if (!record) return null;
    const context = analysisContext(this.#run);
    const generation = this.#run.session?.snapshot?.generation, solve = this.#run.result?.kind === "solve" ? this.#run.result.value : null;
    const backend = generation?.backend ?? solve?.observedBackend ?? this.#run.savedRun?.backend ?? null;
    if (!context || !backend || !["choco", "alloy", "z3"].includes(backend)) return null;
    return { association: { identity: context.identity, closureDigest: context.closure.digest }, declarations: context.declarations,
      backend: backend as "choco" | "alloy" | "z3", ordinal: this.#selected + 1,
      record, previous: records[this.#selected - 1] ?? null };
  }
  private load(): void {
    if (this.#pending || this.#cache.has(this.#selected) || this.#errors.has(this.#selected)) return;
    const request = this.request(); if (!request) return;
    const operation = { controller: new AbortController(), ordinal: this.#selected }; this.#pending = operation; this.render();
    void this.#actions.client.solutionViews(request, { signal: operation.controller.signal, onOutput: () => {} }).then(response => {
      if (this.#pending !== operation) return;
      if (!accepted(response, request)) throw new Error("The rendered view does not match this captured solution");
      this.#cache.set(operation.ordinal, response);
    }).catch(error => {
      if (this.#pending === operation) this.#errors.set(operation.ordinal, `${error instanceof Error ? error.message : String(error)}. Raw Results remain available.`);
    }).finally(() => { if (this.#pending === operation) { this.#pending = null; this.render(); } });
  }
  private render(): void {
    this.renderTemporal();
    const records = this.records(), record = records[this.#selected], artifact = this.artifact(), error = this.#errors.get(this.#selected);
    const index = this.get<HTMLInputElement>(".solution-index");
    if (document.activeElement !== index) index.value = String(this.#selected + 1);
    index.max = String(Math.max(1, records.length)); index.disabled = !records.length;
    this.get(".solution-total").textContent = `/ ${records.length}`;
    this.get<HTMLInputElement>(".solution-follow").checked = this.#follow;
    this.get<HTMLButtonElement>(".solution-previous").disabled = this.#selected <= 0;
    this.get<HTMLButtonElement>(".solution-next").disabled = this.#selected + 1 >= records.length;
    this.get<HTMLButtonElement>(".solution-cancel").hidden = !this.#pending;
    this.get<HTMLButtonElement>(".solution-retry").hidden = !error;
    for (const type of ["text", "dot", "svg"] as const) this.get<HTMLButtonElement>(`.solution-${type}-download`).disabled = !artifact?.[type];
    const captured = this.#run.session?.records[this.#selected];
    const savedLabel = this.#run.savedRun ? ` · saved run (${this.#run.savedRun.membership})` : "";
    this.get(".solution-context").textContent = record ? `${captured?.assertion ? "Assertion witness · " : ""}${record.kind === "trace" ? "Trace" : "Instance"} ${this.#selected + 1} · ${this.#diff ? "Diff" : "Full"}${captured ? ` · bounds ${captured.boundsRevision}${captured.bounds?.traceLength == null ? "" : ` · max trace length ${captured.bounds.traceLength}`}` : ""}${savedLabel}${this.#pending ? " · Rendering…" : ""}` : "No solution yet";
    const key = `${this.#selected}:${this.#view}:${this.#diff}:${!!artifact}:${!!this.#pending}:${!!this.request()}:${error ?? ""}`;
    if (key === this.#key) return; this.#key = key;
    const content = this.get(".solution-content"); content.replaceChildren();
    const message = (text: string): void => { const p = document.createElement("p"); p.className = "result-summary"; p.setAttribute("role", "status"); p.textContent = text; content.append(p); };
    if (!record) { message("Run or request Next to generate a solution. Source and Output remain available."); return; }
    if (error) { message(error); return; }
    if (!artifact) { message(this.request() ? "Rendering this retained solution…" : "Captured model metadata or backend is unavailable. Inspect Raw Results and Output."); return; }
    if (this.#view === "graph" && artifact.previewError) message(artifact.previewError);
    if (this.#view === "graph" && artifact.svg) {
      const frame = document.createElement("iframe"); frame.className = "solution-graph"; frame.title = `Solution ${this.#selected + 1} ${this.#diff ? "Diff" : "full"} graph`;
      frame.setAttribute("sandbox", ""); frame.srcdoc = previewDocument(artifact.svg); content.append(frame);
    } else {
      const pre = document.createElement("pre"); pre.className = "solution-text"; pre.textContent = this.#view === "graph" ? artifact.dot : artifact.text; content.append(pre);
    }
  }
}
