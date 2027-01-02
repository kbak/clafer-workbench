import { SpiderPanel } from "./spider-view.ts";
import { ParallelPanel } from "./parallel-view.ts";
import { BubblePanel } from "./bubble-view.ts";
import { ObjectiveValuesPanel } from "./objective-values-view.ts";
import { ComparisonPanel } from "./comparison-view.ts";
import { interruptionSummary } from "../sessions/interruption.ts";
import { analysisContext, analysisRecords, canAppendData, importedOrigin } from "../results/analysis.ts";
import { DATA_BYTES } from "../results/saved-data.ts";
import { decodeSavedRun, encodeSavedRun, SAVED_RUN_BYTES, SAVED_RUN_FORMAT, SAVED_RUN_VERSION } from "../results/saved-run.ts";
import type { ExportMembership } from "../results/saved-run.ts";
import { optimizationSummary, renderObjectives } from "./optimization-view.ts";
import { RuntimeModelPanel, modelReportSummary } from "./model-report.ts";
import { AssertionsPanel, checkSummary } from "./assertions-view.ts";
import { SolutionPanel } from "./solution-view.ts";
import { SolverSessionClient } from "../client/solver-session.ts";
import type { AssertionDeclaration, SessionAction } from "../sessions/contract.ts";
import "./style.css";
import { Workspace } from "../workspace/workspace.ts";
import type { OpenProposal, Operation, OperationTicket, RunView } from "../workspace/workspace.ts";
import type { Backend, CapturedSource, CompileResult, CompilerDiagnostic, CompilerFormat, SolutionRecord, SolverSettings, Tool } from "../toolchain/contract.ts";
import { TOOLCHAIN } from "../toolchain/contract.ts";
import { defaults } from "../toolchain/commands.ts";
import { NativeClient } from "../client/native-client.ts";
import { executeOperation } from "../workspace/operations.ts";
import { catalogueFor, exampleImportDirective, exampleUrl, findExample } from "../compat/catalogues.ts";
import { normalizeBasePath, resolveEntryRoute } from "../compat/routes.ts";
import { renderCompiler } from "./compiler-view.ts";
import { encodeBundle, readFolder } from "./source-bundle.ts";
import { SourceEditor } from "./editor.ts";
import { OutputConsole } from "./console.ts";
import { installLayout } from "./layout.ts";
import { MatrixPanel, matrixDataset } from "./matrix-view.ts";

const root = document.querySelector<HTMLElement>("#app")!;
root.innerHTML = `
<header class="header"><a class="brand" href="https://gsdlab.github.io/clafer-website/" target="_blank" rel="noopener">Clafer <span>Workbench</span></a>
<nav aria-label="Clafer tools"><button data-tool="ide" aria-pressed="true">IDE</button><button data-tool="configure" aria-pressed="false">Configure</button><button data-tool="optimize" aria-pressed="false">Optimize</button></nav>
<span class="spacer"></span><span class="version">${TOOLCHAIN.version}</span><button id="help">Help</button></header>
<div class="filebar"><button id="new-source">New</button><button id="open-source">Open model…</button><input id="file" type="file" accept=".cfr,.CFR" hidden>
<button id="open-saved-run" title="Open a paired .clafer-run.json saved run into Draft or Reference">Open saved run…</button><input id="saved-run-file" type="file" accept=".json,.clafer-run.json" hidden>
<button id="source-files">Files &amp; imports…</button><input id="folder" type="file" webkitdirectory multiple hidden>
<span class="divider"></span><select id="example-select" aria-label="Tool examples"></select><button id="load-example" disabled>Load</button><button id="copy-example-url" title="Copy selected example URL" disabled>URL</button><button id="copy-example-import" title="Copy //# OPTIONS --import directive" disabled>Import</button>
<span class="divider"></span><button id="save-source">Save source</button>
<span class="divider"></span><label>Copy source to <select id="copy-target" aria-label="Copy source destination"><option value="configure">Configure</option><option value="optimize">Optimize</option><option value="ide">IDE</option></select></label><button id="copy-source">Copy…</button>
<span class="spacer"></span><button id="restore-layout">Restore layout</button></div>
<div id="notice" class="notice" role="status" aria-live="polite"></div>
<main class="main"><div class="workspace"><div class="left">
<section class="source" aria-label="Clafer source"><div class="panelhead"><strong id="filename">Model</strong><span class="spacer"></span><button id="find-source">Find</button><button id="fold-source">Fold</button><button id="unfold-source">Unfold</button><button id="widen-source" title="Give source more space">Widen</button></div>
<div class="source-tabs" role="group" aria-label="Source document"><button data-slot="draft" aria-pressed="true">Draft</button><button data-slot="reference" aria-pressed="false" disabled>Reference</button><span class="spacer"></span><button id="undo" aria-label="Undo source edit">Undo</button><button id="redo" aria-label="Redo source edit">Redo</button></div>
<label id="source-file-row" class="source-file-row" hidden>File <select id="source-file"></select><span id="entry-file-label" class="muted"></span></label><div id="editor" class="editor"></div><div class="source-foot"><span id="source-state"></span><button id="source-help" class="text-button">Source help</button></div></section>
<section class="controls" aria-label="Compiler and solver"><div class="panelhead"><strong>Compiler &amp; solver</strong><span class="spacer"></span><button id="settings">Settings…</button></div>
<div class="control-body"><div class="control-row"><label>Backend <select id="backend"><option value="auto" title="Delegate backend selection to native Clafer ${TOOLCHAIN.version} (Choco for static integer/string models; Z3 for real/double; Alloy for temporal models)">Auto</option><option value="choco" title="Choco solver: static integer, decimal and string models in IDE, Configure and Optimize">Choco</option><option value="alloy" title="Alloy solver: static and temporal models (including Fork and Clafer Model) in IDE and Configure">Alloy</option><option value="z3" title="Z3 SMT solver: static, real/double, bitvector and temporal models in IDE, Configure and Optimize; no UI Max integer control">Z3</option></select></label><button id="compile">Compile</button><label id="run-optimization-label" hidden><input id="run-optimization" type="checkbox" checked>Run optimization</label><label id="use-cache-label" hidden><input id="use-cache" type="checkbox">Use cached results</label><button id="run" class="primary">Run</button><button id="cancel" title="Cancel compilation or model loading" disabled>Cancel</button></div>
<div class="control-row"><label id="scope-override-label" hidden><input id="scope-override" type="checkbox">Override scope</label><label>Scope <input id="scope" type="number" min="1" value="1"></label><button id="set-scope">Set</button><label id="scope-step-label">Step <input id="scope-step" type="number" value="1"></label><button id="inc-scope" title="Increment global scope by Step">Inc</button><label id="limit-label">Batch limit <input id="limit" type="number" min="1" value="1"></label><label id="integer-override-label" hidden><input id="integer-override" type="checkbox">Override integer</label><label id="integer-label" hidden>Max integer <input id="maxint" type="number"></label><button id="set-maxint">Set integer</button><button id="bounds">Scopes…</button></div>
<div class="control-row" id="session-actions"><button id="add-instances" hidden>Add instances…</button><input id="saved-data" type="file" accept=".data,.json" hidden><button id="next">Next</button><button id="reload-model" title="Reload the loaded source and retained solver settings; clear configurations and feature choices">Reload</button><button id="check-all">Check all</button><label id="check-line-label">Line <input id="check-line" type="number" aria-label="Native assertion line" placeholder="all"></label><button id="check-line-run">Check line</button><button id="clafer-model">Clafer Model</button><button id="stop">Stop batch</button><button id="quit">Quit</button><button id="kill">Kill</button><button id="reconnect" hidden>Reconnect</button></div>
<div id="effective-bounds" class="run-state"></div><div id="session-state" class="run-state" role="status"></div>
<div id="run-state" class="run-state" role="status">Ready</div></div></section></div>
<div id="source-resizer" class="resizer vertical" tabindex="0" role="separator" aria-label="Resize source and analysis" aria-orientation="vertical" aria-valuemin="20" aria-valuemax="75" aria-valuenow="34"></div>
<section class="analysis" aria-label="Analysis workspace"><div class="panelhead"><strong id="mode-title">Instance generation</strong><span class="spacer"></span><button id="problems">Problems</button><button id="run-details">Run details…</button><button id="widen-analysis">Widen</button></div>
<div class="analysis-viewbar"><div class="analysis-toolbar"><div role="group" aria-label="Analysis view"><button data-view="text" aria-label="Solution text" title="Native solution text">Text</button><button data-view="graph" aria-label="Solution graph" title="Native solution graph">Graph</button><button data-view="assertions" aria-label="Assertion results">Assertions</button><button data-view="runtime-model" hidden>Loaded model</button><button data-view="objectives" hidden>Objectives</button><button data-view="bubble" hidden>Bubble</button><button data-view="parallel" hidden>Parallel</button><button data-view="spider" hidden>Spider</button><button data-view="compare" hidden>Compare</button><button data-view="matrix" aria-pressed="false">Matrix</button><button data-view="solutions" aria-pressed="true">Raw Results</button><button data-view="compiler" aria-pressed="false">Compiler</button></div><button id="split-view" aria-pressed="false" hidden title="Show two coordinated Optimize views side by side">Split</button><select id="split-second-view" aria-label="Secondary Optimize view" hidden><option value="matrix">Matrix</option><option value="bubble">Bubble</option><option value="parallel">Parallel</option><option value="spider">Spider</option><option value="compare">Compare</option></select><label id="solution-diff-label" title="Show the same retained solution in full or as native changes"><input id="solution-diff" type="checkbox" checked>Diff</label><span class="spacer"></span><label>Format <select id="format"><option value="html" title="Self-contained HTML rendering with comments and error diagnostics">HTML</option><option value="json" title="Compiler JSON intermediate representation (IR)">JSON IR</option><option value="clafer" title="Rich Explicit Clafer with UIDs, multiplicities and group cardinalities">Rich Explicit Clafer</option><option value="core" title="Core Explicit Clafer lowered with provenance annotations">Core Explicit Clafer</option><option value="alloy" title="Alloy (.als) model export with scope and source mappings">Alloy</option><option value="graph" title="Graphviz DOT model inheritance and containment graph">Model graph</option><option value="cvlgraph" title="Graphviz DOT CVL feature/variability diagram">CVL graph</option></select></label></div>
<div class="result-origin"><span id="result-origin">No run yet</span><span class="spacer"></span><button id="download-artifact" hidden>Download artifact</button></div></div>
<div id="result-pages" class="result-pages" hidden><button id="previous-results">Previous</button><span id="result-page-label"></span><button id="next-results">Next</button></div>
<div id="results" class="results" tabindex="0" aria-label="Analysis results"></div>
<aside id="overlay" class="overlay" role="dialog" aria-modal="true" aria-labelledby="overlay-title" hidden><div class="panelhead"><strong id="overlay-title"></strong><span class="spacer"></span><button id="close-overlay" aria-label="Close panel">Close</button></div><div id="overlay-body" class="overlay-body"></div></aside>
</section></div>
<div id="output-resizer" class="resizer horizontal" tabindex="0" role="separator" aria-label="Resize output" aria-orientation="horizontal" aria-valuemin="120" aria-valuemax="600" aria-valuenow="190"></div>
<section class="output" aria-label="Output"><div class="panelhead"><strong>Output</strong><button id="output-help" aria-label="Output help">?</button><span id="output-source" class="muted"></span><span id="output-version" class="muted"></span><span class="spacer"></span><label class="check"><input id="follow" type="checkbox" checked>Follow</label><button id="copy-output">Copy</button><button id="save-output">Save</button><button id="clear-output">Clear…</button><button id="expand-output">Expand</button></div><div id="output-body" class="output-body"></div></section></main>
<footer><span id="footer-target">Draft</span><span>Clafer ${TOOLCHAIN.version} · local workspace</span></footer>
<dialog id="confirm"><form method="dialog"><h2 id="confirm-title">Replace source?</h2><p id="confirm-message"></p><div class="dialog-actions"><button value="cancel" autofocus>Cancel</button><button id="confirm-alternate" value="alternate" hidden></button><button id="confirm-accept" value="confirm" class="primary">Replace</button></div></form></dialog>`;

// Use the full dock width for controls, keeping source usable at laptop widths.
root.querySelector(".main")!.prepend(root.querySelector(".controls")!);

const element = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const input = (id: string) => element<HTMLInputElement>(id);
const select = (id: string) => element<HTMLSelectElement>(id);
const button = (id: string) => element<HTMLButtonElement>(id);
const basePath = normalizeBasePath(document.querySelector<HTMLMetaElement>('meta[name="workbench-base"]')?.content ?? "");
const apiBase = `${location.origin}${basePath}`;
const initialIdeSource = Object.freeze({ title: "Device.cfr", entry: "Device.cfr", files: { "Device.cfr": "Device\n  wireless ?\n" } });
const workspace = new Workspace(initialIdeSource);
let scheduled = false, analysisView = "text", lastResultsKey = "", focusedBeforeOverlay: HTMLElement | SVGElement | null = null;
const selectedExampleByTool = new Map<Tool, string>();
const optimizeEnabled = new Map<"draft" | "reference", boolean>();
const cacheEnabled = new Map<"draft" | "reference", boolean>();
let dataTarget: OperationTicket | null = null;
const viewByDocument = new Map<string, string>();
const splitByDocument = new Map<string, boolean>();
type CoordinatedView = "matrix" | "bubble" | "parallel" | "spider" | "compare";
const coordinatedViews: readonly CoordinatedView[] = ["matrix", "bubble", "parallel", "spider", "compare"];
const splitSecondByDocument = new Map<string, CoordinatedView>();
const solutionViewByDocument = new Map<string, string>();
const diffByDocument = new Map<string, boolean>();
const assertionPanels = new Map<string, AssertionsPanel>();
const modelPanels = new Map<string, RuntimeModelPanel>();
const assertionLines = new Map<string, string>();
const solutionPanels = new Map<string, SolutionPanel>();
let activeSolutionPanel: SolutionPanel | null = null;
const formatByDocument = new Map<string, string>();
const pagesByRun = new Map<string, number>();
const matrices = new Map<string, MatrixPanel>();
const comparisons = new Map<string, ComparisonPanel>();
const objectivePanels = new Map<string, ObjectiveValuesPanel>();
const bubbles = new Map<string, BubblePanel>();
const parallels = new Map<string, ParallelPanel>();
const spiders = new Map<string, SpiderPanel>();
let pagedRun: string | undefined;
let updateBoundsOverlay: (() => void) | null = null;
let openRequest: string | undefined;
let folderRequest: string | undefined;
let urlLoad: { controller: AbortController; request: string } | undefined;
const editor = new SourceEditor(workspace, element("editor"), schedule);
const output = new OutputConsole(element("output-body"), input("follow"));
const layout = installLayout(root);
const solverClients = new Map<string, SolverSessionClient>();
const requestedBounds = new Map<string, Record<string, string>>();
const client = new NativeClient(apiBase, workspace.sessionId, schedule);
const labels: Record<Tool, string> = { ide: "IDE", configure: "Configure", optimize: "Optimize" };
function notify(message: string): void { element("notice").textContent = message; }
function schedule(): void { if (!scheduled) { scheduled = true; requestAnimationFrame(() => { scheduled = false; render(); }); } }
function writeRoute(replace = false): void {
  if (location.hash !== workspace.route()) history[replace ? "replaceState" : "pushState"]({}, "", workspace.route());
}
function changeTool(tool: Tool): void { workspace.selectTool(tool); closeOverlay(false); writeRoute(); lastResultsKey = ""; render(); }
function safe(action: () => unknown): void { try { Promise.resolve(action()).catch(error => notify(error instanceof Error ? error.message : String(error))); } catch (error) { notify(error instanceof Error ? error.message : String(error)); } }

// [impl->req~shell-layout~1]
// [impl->req~shell-console~1]
function describe(run: RunView | undefined): string {
  if (!run) return "Ready";
  if (run.savedRun || run.result?.kind === "load-model") return optimizationSummary(run);
  if (run.kind === "load-model" && run.status === "running") return "Loading model without solving…";
  if (run.session) return describeSession(run);
  if (run.status === "running") return run.kind !== "solve" ? "Compiling…" : "Solving…";
  if (run.status === "stopping") return "Cancelling…";
  if (run.status === "superseded") return "Superseded by a newer operation";
  if (run.error) return run.error;
  if (run.result?.kind === "compile-all") {
    const batch = run.result.value;
    if (batch.status === "cancelled") return "Compilation cancelled · completed representations retained";
    if (!batch.closure && batch.imports.end !== "exited") return `Import capture ${batch.imports.end} · see Output`;
    const interrupted = batch.outputs.find(output => output.process.end !== "exited");
    if (interrupted) return `Compilation ${interrupted.process.end} · completed representations retained`;
    if (batch.status === "failed") return "Compilation failed · see Problems and Output";
    const unavailable = batch.outputs.filter(output => output.artifact === null).map(output => output.format).join(", ");
    return batch.status === "complete" ? "Compilation complete" : `Compilation partly available · ${unavailable || "some outputs"} unavailable`;
  }
  if (run.result?.kind === "compile") return run.result.value.artifact === null ? "Compilation failed · see Output" : "Compilation complete";
  if (run.result?.kind === "solve") {
    const result = run.result.value;
    const outcomes: Record<string, string> = {
      limited: "Batch limit reached · search incomplete", exhausted: "Search exhausted within these bounds",
      "infeasible-within-bounds": "No feasible instance within these bounds", cancelled: "Cancelled · retained results may be incomplete",
      "timed-out": "Time limit reached · search incomplete", "output-limit": "Output limit reached · search incomplete",
      "tool-error": "Solver failed · see Output", "protocol-error": "Unrecognized solver result · see Output", inconclusive: "Inconclusive search",
    };
    return `${outcomes[result.outcome.kind]} · ${result.records.length} result${result.records.length === 1 ? "" : "s"}`;
  }
  return "Operation finished";
}
// [impl->req~session-dock~1]
function describeSession(run: RunView): string {
  const session = run.session!, snapshot = session.snapshot;
  if (session.connection !== "connected") return `${session.connection === "connecting" ? "Connecting…" : session.connection === "lost" ? "Session unavailable" : "Disconnected · Reconnect to resume"}${session.message ? ` · ${session.message}` : ""}`;
  if (!snapshot) return "Starting solver…";
  if (snapshot.reload?.status === "failed") return `Reload not applied · previous results retained${snapshot.reload.message ? ` · ${snapshot.reload.message}` : ""}`;
  if (run.ticket.tool === "optimize") return optimizationSummary(run);
  const outcomes: Record<string, string> = { instances: "Batch complete", "no-fork-alternative": "No alternative trace for this fork", "no-other-configuration": "No other configuration within these bounds", exhausted: "Search exhausted within these bounds", "infeasible-within-bounds": "No feasible instance within these bounds", inconclusive: "Inconclusive search", cancelled: "Cancelled", killed: "Killed", "timed-out": "Time limit reached", "output-limit": "Output limit reached", "tool-error": "Solver failed", "protocol-error": "Unrecognized solver result" };
  const latestModel = session.modelReports?.at(-1);
  if (snapshot.state === "ready" && snapshot.request.action.kind === "clafer-model" && latestModel?.requestId === snapshot.request.requestId) return modelReportSummary(latestModel);
  const latestCheck = session.checks?.at(-1);
  if (snapshot.state === "ready" && snapshot.request.action.kind === "check" && latestCheck?.requestId === snapshot.request.requestId) return checkSummary(latestCheck);
  const reset = run.ticket.tool === "configure" && snapshot.reload?.status === "committed" && snapshot.request.action.kind === "start";
  const state = snapshot.state === "ready" && reset ? "Reloaded · Get instances to generate configurations" : snapshot.state === "ready" ? snapshot.request.status === "stopped" ? "Batch stopped · completed results retained" : outcomes[snapshot.generation.outcome ?? ""] ?? "Ready"
    : snapshot.state === "closed" ? "Session closed" : snapshot.state === "stopping" ? "Stopping after the current search…"
    : snapshot.state === "reloading" ? "Preparing replacement · current results retained"
    : snapshot.state === "closing" ? "Closing solver…" : snapshot.state === "starting" ? "Starting solver…" : "Solver working…";
  // [impl->req~configuration-batches~1]
  const batch = snapshot.request.batch;
  return `${state}${batch?.requested ? ` · Batch: ${batch.completed} of ${batch.requested}` : ""} · ${session.records.length} retained${snapshot.message || session.message ? ` · ${snapshot.message ?? session.message}` : ""}`;
}
// [impl->req~session-reload~1]
function sessionRun(): RunView | undefined {
  const doc = workspace.document()!;
  if (workspace.active.tool === "optimize" && doc.activeAnalysisId !== doc.activeSessionId) return undefined;
  return doc.runs.find(run => run.ticket.operationId === doc.activeSessionId);
}
function analysisRun(): RunView | undefined {
  const doc = workspace.document()!;
  return workspace.active.tool === "optimize"
    ? doc.runs.find(run => run.ticket.operationId === doc.activeAnalysisId)
    : sessionRun() ?? doc.runs.find(run => run.ticket.operationId === doc.activeAnalysisId);
}
// [impl->req~saved-results~1]
function buildSavedRun(run: RunView, membership: ExportMembership, records: readonly SolutionRecord[]): string {
  const context = analysisContext(run);
  if (!context) throw new Error("Captured model metadata is unavailable for saved-run export");
  const doc = workspace.document(run.ticket);
  const title = doc?.title ?? run.source.entry;
  const backend = run.session?.snapshot?.generation.backend ?? (run.result?.kind === "solve" ? run.result.value.observedBackend : run.savedRun?.backend ?? null);
  const outcome = run.session?.snapshot?.generation.outcome ?? (run.result?.kind === "solve" ? run.result.value.outcome.kind : run.savedRun?.outcome ?? (run.result?.kind === "load-model" ? "loaded" : run.status));
  const effectiveBounds = run.session?.snapshot?.generation.bounds ?? run.savedRun?.effectiveBounds ?? null;
  return encodeSavedRun({
    format: SAVED_RUN_FORMAT,
    version: SAVED_RUN_VERSION,
    source: {
      title,
      entry: run.source.entry,
      files: run.source.files,
      ...(run.source.importBase ? { importBase: run.source.importBase } : {}),
    },
    closure: context.closure,
    declarations: context.declarations,
    provenance: {
      tool: run.ticket.tool,
      backend,
      outcome,
      membership,
      exportedAt: new Date().toISOString(),
      requestedSettings: run.settings,
      effectiveBounds,
      originalRunId: run.savedRun?.originalRunId ?? context.identity.runId,
      originalRevision: run.savedRun?.originalRevision ?? run.ticket.revision,
      originalToolchainRevision: run.savedRun?.originalToolchainRevision ?? context.identity.toolchainRevision,
    },
    records,
  });
}
function pendingReload(): RunView | undefined { const doc = workspace.document()!; return doc.runs.find(run => run.ticket.operationId === doc.pendingReloadId); }
async function startSession(operation: Operation): Promise<void> {
  let previousState = "";
  const session = new SolverSessionClient(apiBase, workspace, operation, () => {
    const candidate = workspace.document(operation.ticket)?.runs.find(run => run.ticket.operationId === operation.ticket.operationId);
    const state = `${candidate?.session?.snapshot?.reload?.status}:${candidate?.status}`;
    if (operation.reloadFrom && state !== previousState) {
      previousState = state;
      void solverClients.get(operation.reloadFrom)?.refresh();
    }
    if (workspace.document(operation.ticket)?.activeSessionId === operation.ticket.operationId && candidate?.ticket.tool === "configure" && candidate.reloadFrom && candidate.session?.snapshot?.reload?.status === "committed" && !matrices.has(candidate.ticket.operationId)) {
      try {
        const dataset = matrixDataset(candidate), previous = matrices.get(candidate.reloadFrom);
        if (dataset) {
          const panel = new MatrixPanel(candidate, dataset, { overlay: showOverlay, download, notify, savedRun: buildSavedRun });
          if (previous) panel.retainValueFilters(previous); matrices.set(candidate.ticket.operationId, panel);
        }
      } catch { /* Rendering exposes rejected metadata alongside retained raw results. */ }
    }
    schedule();
  });
  solverClients.set(operation.ticket.operationId, session); await session.start();
}
function liveSession(run = sessionRun()): boolean { return !!run?.session && !["finished", "failed", "superseded"].includes(run.status); }
async function solverAction(action: SessionAction, captured = sessionRun()): Promise<void> {
  if (!captured) throw new Error("Run this model before sending solver commands");
  const session = solverClients.get(captured.ticket.operationId);
  if (!session) throw new Error("This solver session is unavailable");
  await session.action(action); render();
}
function renderSessionControls(): void {
  const doc = workspace.document()!, run = sessionRun(), session = run?.session, snapshot = session?.snapshot;
  const optimize = workspace.active.tool === "optimize", enabled = !optimize, live = liveSession(run), connected = session?.connection === "connected";
  const pending = pendingReload();
  const ready = live && connected && snapshot?.state === "ready" && !pending;
  const modelOnly = optimize && optimizeEnabled.get(workspace.active.slot) === false;
  element("run-optimization-label").hidden = !optimize;
  element("use-cache-label").hidden = !optimize;
  input("use-cache").checked = cacheEnabled.get(workspace.active.slot) ?? false;
  input("use-cache").disabled = live || modelOnly;
  input("use-cache").title = "Reuse complete fronts in this browser session. Source/import contents, settings and toolchain must match. The cache expires and is cleared when the service restarts.";
  input("run-optimization").checked = !modelOnly; input("run-optimization").disabled = live;
  button("add-instances").hidden = !optimize; button("add-instances").disabled = !canAppendData(analysisRun());
  button("add-instances").title = "Append native JSON .data, legacy text .data, or compatible paired .clafer-run.json instances to the captured model. Finish or Quit a live optimization first.";
  select("backend").disabled = live || modelOnly;
  button("run").disabled = live || !!pending;
  button("compile").disabled = !!pending;
  element("session-actions").hidden = false;
  for (const key of ["scope", "integer"]) {
    element(`${key}-override-label`).hidden = !optimize || (key === "integer" && doc.settings.backend === "z3");
    input(`${key}-override`).checked = (key === "scope" ? doc.settings.scope : doc.settings.maxInt) !== undefined;
    input(`${key}-override`).disabled = live || modelOnly;
  }
  element("limit-label").hidden = optimize;
  input("scope").disabled = optimize && (live || modelOnly || doc.settings.scope === undefined);
  input("maxint").disabled = optimize && (live || modelOnly || doc.settings.maxInt === undefined);
  for (const id of ["set-scope", "inc-scope", "bounds"]) { button(id).hidden = !enabled; button(id).disabled = !ready || (id !== "bounds" && !snapshot?.generation.bounds); }
  element("scope-step-label").hidden = !enabled;
  button("next").disabled = !ready;
  button("reload-model").hidden = workspace.active.tool === "optimize"; button("reload-model").disabled = !ready;
  button("reload-model").title = workspace.active.tool === "configure"
    ? "Reload the loaded source and retained solver settings; clear configurations and feature choices"
    : "Reload the loaded model from solution 1 while preserving scopes, integer bounds and trace length";
  for (const id of ["check-all", "check-line-run"]) { button(id).hidden = workspace.active.tool !== "ide"; button(id).disabled = !ready; }
  button("clafer-model").hidden = workspace.active.tool === "optimize";
  button("clafer-model").disabled = !ready || snapshot?.generation.backend !== "alloy";
  button("clafer-model").title = snapshot?.generation.backend === "alloy"
    ? "Print the loaded native model with its current scopes and unsat markings"
    : "Available for a loaded Alloy IDE or Configure session, including Auto when it selects Alloy";
  element("check-line-label").hidden = workspace.active.tool !== "ide";
  input("check-line").disabled = !ready;
  if (document.activeElement !== input("check-line")) input("check-line").value = assertionLines.get(doc.source.documentId) ?? "";
  const lineHelp = snapshot?.generation.backend === "z3" ? "Starting line in the combined model, including imports. Blank or non-positive checks all." : "Local line in each source file, including assertion continuation lines. Several imports may match. Blank or non-positive checks all.";
  input("check-line").title = lineHelp; button("check-line-run").title = lineHelp;
  button("next").textContent = optimize ? "Continue" : workspace.active.tool === "configure" ? "Get instances" : "Next";
  button("stop").textContent = pending ? "Cancel reload" : optimize ? "Stop" : "Stop batch";
  button("stop").disabled = pending ? pending.session?.connection !== "connected" : !live || !connected || !snapshot || !["starting", "busy"].includes(snapshot.state) || !["start", "next", "optimize", "fork", "next-configuration"].includes(snapshot.request.action.kind);
  button("quit").disabled = !live || !connected || !snapshot || ["closing", "closed"].includes(snapshot.state);
  button("kill").disabled = !live || !connected;
  button("reconnect").hidden = session?.connection !== "disconnected" && pending?.session?.connection !== "disconnected";
  const backend = live ? snapshot?.generation.backend ?? doc.settings.backend : doc.settings.backend;
  element("integer-label").hidden = optimize ? doc.settings.backend === "z3" : backend !== "choco" && backend !== "alloy";
  button("set-maxint").hidden = !enabled || element("integer-label").hidden;
  button("set-maxint").disabled = !ready || !snapshot?.generation.bounds;
  input("scope").min = backend === "z3" || (live && backend === "alloy") ? "0" : "1";
  const drafts = requestedBounds.get(doc.source.documentId);
  if (document.activeElement !== input("scope-step")) input("scope-step").value = drafts?.step ?? "1";
  for (const key of ["scope", "maxint"]) if (live && !optimize && document.activeElement !== input(key)) {
    const effective = key === "scope" ? snapshot?.generation.bounds?.defaultScope : snapshot?.generation.bounds?.integers?.max;
    input(key).value = drafts?.[key] ?? (effective === undefined ? "" : String(effective));
  }
  const bounds = snapshot?.generation.bounds, ints = bounds?.integers;
  const requested = snapshot?.request.action;
  const detail = bounds ? `Effective: ${snapshot!.generation.backend} · scope ${bounds.defaultScope}${ints ? ` · integer ${ints.min === null ? `max ${ints.max}` : `${ints.min}…${ints.max}`}` : ""}${bounds.traceLength === undefined ? "" : ` · max trace length ${bounds.traceLength ?? "unavailable"}`} · bounds ${snapshot!.generation.boundsRevision}` : live ? "Effective bounds pending" : "";
  const shown = optimize && !modelOnly && run ? snapshot?.generation.requested ?? run.settings : doc.settings;
  const overrides = optimize ? `${modelOnly ? "Next optimization" : "Requested"}: scope ${shown.scope ?? "native/source"}${shown.backend === "z3" ? "" : ` · integer ${shown.maxInt ?? "native/source"}`} · ` : "";
  element("effective-bounds").textContent = overrides + detail + (requested && "value" in requested ? ` · requested ${requested.kind}: ${requested.value}` : "");
  element("effective-bounds").title = element("effective-bounds").textContent!;
  const displayed = optimize ? analysisRun() : run;
  element("session-state").textContent = displayed ? `Loaded revision ${displayed.ticket.revision}${displayed.matchesCurrentSource ? "" : " · editor has newer edits"} · ${describe(displayed)}` : "No solver session loaded";
  if (pending) element("session-state").textContent += ` · Reload revision ${pending.ticket.revision}: ${pending.session?.connection === "connected" ? "preparing" : pending.session?.connection}`;
  element("session-state").title = element("session-state").textContent!;
  element("session-state").hidden = false; element("effective-bounds").hidden = false;
}
function render(): void {
  const doc = workspace.document()!, target = workspace.active;
  editor.activate();
  const latestCompile = doc.runs.findLast(run => run.result?.kind === "compile" || run.result?.kind === "compile-all");
  const diagnostics = diagnosticsFor(latestCompile);
  button("problems").textContent = `Problems${diagnostics.length ? ` (${diagnostics.length})` : ""}`;
  editor.editor.session.setAnnotations(latestCompile?.matchesCurrentSource ? diagnostics.filter(d => d.file === editor.file && d.line && d.column).map(d => ({
    row: d.line! - 1, column: d.column! - 1, text: d.message, type: d.severity,
  })) : []);
  analysisView = viewByDocument.get(doc.source.documentId) ?? (target.tool === "ide" ? "text" : "matrix");
  select("format").value = formatByDocument.get(doc.source.documentId) ?? "html";
  root.querySelectorAll<HTMLButtonElement>("[data-tool]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.tool === target.tool)));
  // [impl->req~catalogues-routes~1]
  const exampleSelect = select("example-select");
  if (exampleSelect.dataset.catalogueTool !== target.tool) {
    exampleSelect.replaceChildren();
    const blankOpt = document.createElement("option"); blankOpt.value = ""; blankOpt.textContent = "Choose example…"; exampleSelect.append(blankOpt);
    for (const entry of catalogueFor(target.tool)) {
      const opt = document.createElement("option"); opt.value = entry.file; opt.textContent = entry.label; exampleSelect.append(opt);
    }
    exampleSelect.dataset.catalogueTool = target.tool;
    exampleSelect.value = selectedExampleByTool.get(target.tool) ?? "";
  }
  const chosenExample = findExample(target.tool, exampleSelect.value);
  button("load-example").disabled = !chosenExample;
  button("copy-example-url").disabled = !chosenExample;
  button("copy-example-import").disabled = !chosenExample || chosenExample.kind !== "model";
  root.querySelectorAll<HTMLButtonElement>("[data-slot]").forEach(b => {
    b.setAttribute("aria-pressed", String(b.dataset.slot === target.slot));
    b.disabled = b.dataset.slot === "reference" && !workspace.document({ tool: target.tool, slot: "reference" });
  });
  element("filename").textContent = editor.file;
  element("source-file-row").hidden = Object.keys(doc.source.files).length < 2;
  element("entry-file-label").textContent = `Entry: ${doc.source.entry}`; element("entry-file-label").title = doc.source.entry;
  const filesKey = Object.keys(doc.source.files).join("\0");
  if (select("source-file").dataset.files !== filesKey) {
    select("source-file").replaceChildren();
    for (const name of Object.keys(doc.source.files)) { const option = document.createElement("option"); option.value = name; option.textContent = name; select("source-file").append(option); }
    select("source-file").dataset.files = filesKey;
  }
  select("source-file").value = editor.file;
  element("source-state").textContent = `${target.slot === "draft" ? "Draft" : "Reference"} · revision ${doc.source.revision}${doc.dirty ? " · modified" : ""}`;
  element("output-source").textContent = `${labels[target.tool]} / ${target.slot}`;
  element("footer-target").textContent = `${labels[target.tool]} · ${doc.title} · ${target.slot}`;
  element("mode-title").textContent = target.tool === "ide" ? "Instance generation" : target.tool === "configure" ? "Configuration exploration" : "Optimization";
  select("backend").value = doc.settings.backend;
  (select("backend").querySelector('option[value="alloy"]') as HTMLOptionElement).disabled = target.tool === "optimize";
  for (const key of ["scope", "limit", "maxint"]) {
    const value = key === "maxint" ? doc.settings.maxInt : doc.settings[key as "scope" | "limit"];
    if (document.activeElement !== input(key)) input(key).value = value === undefined ? target.tool === "optimize" && key !== "limit" ? requestedBounds.get(doc.source.documentId)?.[key] ?? (key === "scope" ? "25" : "127") : "" : String(value);
  }
  element("integer-label").hidden = !["choco", "alloy"].includes(doc.settings.backend);
  button("run").textContent = target.tool === "ide" ? "Run" : target.tool === "configure" ? "Generate batch" : optimizeEnabled.get(workspace.active.slot) === false ? "Load model" : "Optimize";
  const active = doc.runs.filter(run => run.kind !== "session" && (run.status === "running" || run.status === "stopping"));
  button("cancel").disabled = !active.some(run => run.status === "running");
  element("run-state").textContent = describe(active.at(-1) ?? doc.runs.at(-1));
  renderSessionControls();
  button("undo").disabled = !editor.editor.session.getUndoManager().hasUndo();
  button("redo").disabled = !editor.editor.session.getUndoManager().hasRedo();
  output.render(doc);
  const documentIds = new Set((["ide", "configure", "optimize"] as const).flatMap(tool =>
    (["draft", "reference"] as const).flatMap(slot => { const item = workspace.document({ tool, slot }); return item ? [item.source.documentId] : []; })));
  output.retain(documentIds);
  for (const state of [viewByDocument, splitByDocument, splitSecondByDocument, solutionViewByDocument, diffByDocument, formatByDocument, requestedBounds, assertionLines]) for (const id of state.keys()) if (!documentIds.has(id)) state.delete(id);
  const retainedRuns = new Set((["ide", "configure", "optimize"] as const).flatMap(tool =>
    (["draft", "reference"] as const).flatMap(slot => workspace.document({ tool, slot })?.runs.map(run => run.ticket.operationId) ?? [])));
  for (const [id, session] of solverClients) if (!retainedRuns.has(id)) { void session.dispose(); solverClients.delete(id); }
  for (const [id, panel] of solutionPanels) if (!retainedRuns.has(id)) { panel.deactivate(); solutionPanels.delete(id); }
  for (const id of assertionPanels.keys()) if (!retainedRuns.has(id)) assertionPanels.delete(id);
  for (const id of modelPanels.keys()) if (!retainedRuns.has(id)) modelPanels.delete(id);
  for (const [id, panel] of comparisons) if (!retainedRuns.has(id)) { panel.dispose(); comparisons.delete(id); }
  for (const [id, panel] of bubbles) if (!retainedRuns.has(id)) { panel.dispose(); bubbles.delete(id); }
  for (const [id, panel] of parallels) if (!retainedRuns.has(id)) { panel.dispose(); parallels.delete(id); }
  for (const [id, panel] of spiders) if (!retainedRuns.has(id)) { panel.dispose(); spiders.delete(id); }
  for (const id of objectivePanels.keys()) if (!retainedRuns.has(id)) objectivePanels.delete(id);
  for (const id of matrices.keys()) if (!retainedRuns.has(id)) matrices.delete(id);
  renderResults(doc.runs);
  updateBoundsOverlay?.();
}
function compilerOutput(run: RunView | undefined, format: string): CompileResult | undefined {
  if (run?.result?.kind === "compile-all") return run.result.value.outputs.find(output => output.format === format);
  return run?.result?.kind === "compile" && run.result.value.format === format ? run.result.value : undefined;
}
function diagnosticsFor(run: RunView | undefined): readonly CompilerDiagnostic[] {
  if (run?.result?.kind === "compile") return run.result.value.diagnostics;
  if (run?.result?.kind !== "compile-all") return [];
  if (!run.result.value.closure) return [{ severity: "error", message: "The imports could not be captured. See Output for the native message." }];
  const seen = new Set<string>();
  return run.result.value.outputs.flatMap(output => output.diagnostics).filter(diagnostic => {
    const key = JSON.stringify(diagnostic); if (seen.has(key)) return false; seen.add(key); return true;
  });
}
function analysisMatrix(run: RunView): MatrixPanel | undefined {
  let panel = matrices.get(run.ticket.operationId);
  if (!panel) {
    const dataset = matrixDataset(run);
    if (dataset) {
      panel = new MatrixPanel(run, dataset, { overlay: showOverlay, download, notify, savedRun: buildSavedRun });
      if (run.ticket.tool === "configure" && run.reloadFrom && run.session?.snapshot?.reload?.status === "committed") {
        const previous = matrices.get(run.reloadFrom); if (previous) panel.retainValueFilters(previous);
      }
      matrices.set(run.ticket.operationId, panel);
    }
  }
  return panel;
}
function isCoordinatedView(view: string): view is CoordinatedView {
  return (coordinatedViews as readonly string[]).includes(view);
}
function defaultSplitPartner(primary: CoordinatedView): CoordinatedView {
  return primary === "matrix" ? "bubble" : "matrix";
}
function coordinatedPanel(view: CoordinatedView, panel: MatrixPanel, run: RunView): { element: HTMLElement; update: (run: RunView) => void } {
  if (view === "spider" && panel.selection) {
    let spider = spiders.get(run.ticket.operationId);
    if (!spider) { spider = new SpiderPanel(panel, run, showOverlay); spiders.set(run.ticket.operationId, spider); }
    return spider;
  }
  if (view === "parallel" && panel.selection) {
    let parallel = parallels.get(run.ticket.operationId);
    if (!parallel) { parallel = new ParallelPanel(panel, run, showOverlay); parallels.set(run.ticket.operationId, parallel); }
    return parallel;
  }
  if (view === "bubble" && panel.selection) {
    let bubble = bubbles.get(run.ticket.operationId);
    if (!bubble) { bubble = new BubblePanel(panel, run, showOverlay); bubbles.set(run.ticket.operationId, bubble); }
    return bubble;
  }
  if (view === "compare" && panel.selection) {
    let comparison = comparisons.get(run.ticket.operationId);
    if (!comparison) { comparison = new ComparisonPanel(panel, run, download); comparisons.set(run.ticket.operationId, comparison); }
    return comparison;
  }
  return panel;
}
// [impl->req~ide-views~1]
// [impl->req~analysis-selection~1]
function renderResults(runs: readonly RunView[]): void {
  const format = select("format").value;
  const nativeView = analysisView === "text" || analysisView === "graph";
  const docId = workspace.document()!.source.documentId;
  input("solution-diff").checked = diffByDocument.get(docId) ?? true;
  element("solution-diff-label").hidden = workspace.active.tool !== "ide" || !nativeView;
  for (const view of ["text", "graph", "assertions"]) root.querySelector<HTMLButtonElement>(`[data-view="${view}"]`)!.hidden = workspace.active.tool !== "ide";
  const latestCompile = runs.findLast(run => run.result?.kind === "compile-all" || (run.result?.kind === "compile" && run.result.value.format === format));
  const current = compilerOutput(latestCompile, format);
  const retained = runs.findLast(run => compilerOutput(run, format)?.artifact != null);
  const displayCompile = current && (current.artifact !== null || current.diagnosticArtifact) ? latestCompile : retained;
  const run = analysisView === "compiler" ? displayCompile : analysisRun();
  for (const view of ["objectives", "compare", "bubble", "parallel", "spider"]) root.querySelector<HTMLButtonElement>(`[data-view="${view}"]`)!.hidden = workspace.active.tool !== "optimize";
  const splitEligible = workspace.active.tool === "optimize" && isCoordinatedView(analysisView);
  const splitEnabled = splitEligible && (splitByDocument.get(docId) ?? false);
  let splitSecond: CoordinatedView = splitSecondByDocument.get(docId) ?? defaultSplitPartner(isCoordinatedView(analysisView) ? analysisView : "matrix");
  if (splitEligible && splitSecond === analysisView) {
    splitSecond = defaultSplitPartner(analysisView);
    splitSecondByDocument.set(docId, splitSecond);
  }
  button("split-view").hidden = workspace.active.tool !== "optimize";
  button("split-view").setAttribute("aria-pressed", String(splitEnabled));
  select("split-second-view").hidden = !splitEnabled;
  select("split-second-view").value = splitSecond;
  const modelRun = sessionRun();
  root.querySelector<HTMLButtonElement>('[data-view="runtime-model"]')!.hidden = workspace.active.tool === "optimize" || !(modelRun?.session?.modelReports?.length || modelRun?.session?.snapshot?.generation.backend === "alloy");
  const compiled = compilerOutput(run, format);
  const retainedAfterFailure = analysisView === "compiler" && latestCompile && run && run !== latestCompile;
  element("result-origin").textContent = run ? `${retainedAfterFailure ? "Previous successful compilation · " : ""}${run.ticket.slot} · revision ${run.ticket.revision}${run.matchesCurrentSource ? "" : " · source has newer edits"}` : "No result for this document";
  element("result-origin").title = element("result-origin").textContent ?? "";
  const records = run ? analysisRecords(run) : [];
  const page = run ? pagesByRun.get(run.ticket.operationId) ?? 0 : 0;
  pagedRun = run?.ticket.operationId;
  element("result-pages").hidden = analysisView !== "solutions" || records.length <= 50;
  button("previous-results").disabled = page === 0;
  button("next-results").disabled = (page + 1) * 50 >= records.length;
  element("result-page-label").textContent = `${page * 50 + 1}–${Math.min((page + 1) * 50, records.length)} of ${records.length} results`;
  const key = `${workspace.document()!.source.documentId}:${analysisView}:${splitEnabled}:${splitSecond}:${format}:${run?.ticket.operationId}:${latestCompile?.ticket.operationId}:${page}:${records.length}:${run?.session?.snapshot?.state}:${run?.session?.snapshot?.generation.boundsRevision}:${run?.session?.snapshot?.generation.outcome}:${run?.session?.snapshot?.generation.cache?.status}:${run?.session?.snapshot?.generation.interruption?.kind}:${run?.session?.connection}`;
  if (!nativeView && activeSolutionPanel) { activeSolutionPanel.deactivate(); activeSolutionPanel = null; }
  if (!nativeView && analysisView !== "matrix" && analysisView !== "compare" && analysisView !== "bubble" && analysisView !== "parallel" && analysisView !== "spider" && analysisView !== "objectives" && analysisView !== "assertions" && analysisView !== "runtime-model" && key === lastResultsKey) return;
  lastResultsKey = key;
  const host = element("results");
  host.classList.toggle("matrix-host", analysisView === "matrix" || analysisView === "compare" || analysisView === "bubble" || analysisView === "parallel" || analysisView === "spider");
  host.classList.toggle("objectives-host", analysisView === "objectives");
  host.classList.toggle("native-host", nativeView || analysisView === "assertions" || analysisView === "runtime-model");
  select("format").parentElement!.hidden = analysisView === "matrix" || analysisView === "compare" || analysisView === "bubble" || analysisView === "parallel" || analysisView === "spider" || nativeView || analysisView === "assertions" || analysisView === "runtime-model" || analysisView === "objectives";
  root.querySelectorAll<HTMLElement>("[data-view]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.view === analysisView)));
  button("download-artifact").hidden = analysisView !== "compiler" || !compiled;
  if (analysisView === "objectives") {
    let values = run ? objectivePanels.get(run.ticket.operationId) : undefined;
    if (run && !values && analysisContext(run)?.declarations.objectives?.length) {
      try { const matrix = analysisMatrix(run); if (matrix) { values = new ObjectiveValuesPanel(matrix, run, showOverlay); objectivePanels.set(run.ticket.operationId, values); } }
      catch { /* Native objective definitions remain available if typed records are rejected. */ }
    }
    if (run) values?.update(run); renderObjectives(host, run, values?.element); return;
  }
  if (analysisView === "runtime-model" && run) {
    let panel = modelPanels.get(run.ticket.operationId);
    if (!panel) { panel = new RuntimeModelPanel(run, download); modelPanels.set(run.ticket.operationId, panel); }
    if (host.firstElementChild !== panel.element) host.replaceChildren(panel.element);
    panel.update(run); return;
  }
  if (analysisView === "assertions" && run) {
    let panel = assertionPanels.get(run.ticket.operationId);
    if (!panel) { panel = new AssertionsPanel(run, { witness: showWitness, source: showAssertionSource }); assertionPanels.set(run.ticket.operationId, panel); }
    if (host.firstElementChild !== panel.element) host.replaceChildren(panel.element);
    panel.update(run); return;
  }
  if (nativeView && run) {
    let panel = solutionPanels.get(run.ticket.operationId);
    if (!panel) { panel = new SolutionPanel(run, { client, download, command: solverAction }); solutionPanels.set(run.ticket.operationId, panel); }
    if (activeSolutionPanel !== panel) activeSolutionPanel?.deactivate();
    activeSolutionPanel = panel;
    if (host.firstElementChild !== panel.element) host.replaceChildren(panel.element);
    panel.update(run, analysisView as "text" | "graph", diffByDocument.get(docId) ?? true, liveSession(run) && !pendingReload()); return;
  }
  if (!run && activeSolutionPanel) { activeSolutionPanel.deactivate(); activeSolutionPanel = null; }
  if (isCoordinatedView(analysisView) && run) {
    try {
      const panel = analysisMatrix(run);
      if (panel) {
        const primary = coordinatedPanel(analysisView, panel, run);
        if (splitEnabled && panel.selection && splitSecond !== analysisView) {
          const secondary = coordinatedPanel(splitSecond, panel, run);
          let container = host.firstElementChild?.classList.contains("split-container") ? (host.firstElementChild as HTMLElement) : null;
          if (!container) {
            container = document.createElement("div");
            container.className = "split-container";
            const p1 = document.createElement("div"); p1.className = "split-pane split-primary";
            const p2 = document.createElement("div"); p2.className = "split-pane split-secondary";
            container.append(p1, p2);
            host.replaceChildren(container);
          }
          const primaryPane = container.children[0] as HTMLElement, secondaryPane = container.children[1] as HTMLElement;
          if (primaryPane.firstElementChild !== primary.element) primaryPane.replaceChildren(primary.element);
          if (secondaryPane.firstElementChild !== secondary.element) secondaryPane.replaceChildren(secondary.element);
          primary.update(run);
          secondary.update(run);
          return;
        }
        if (host.firstElementChild !== primary.element) host.replaceChildren(primary.element);
        primary.update(run); return;
      }
    } catch (error) {
      host.replaceChildren(); const unavailable = document.createElement("p"); unavailable.className = "result-summary";
      unavailable.textContent = `${analysisView === "spider" ? "Spider chart" : analysisView === "parallel" ? "Parallel chart" : analysisView === "bubble" ? "Bubble chart" : analysisView === "compare" ? "Comparison" : "Matrix"} unavailable: ${error instanceof Error ? error.message : String(error)}. Raw Results and Output remain available.`;
      host.append(unavailable); return;
    }
  }
  host.replaceChildren();
  if (!run || (!run.result && !run.session)) {
    const empty = document.createElement("div"); empty.className = "empty";
    const heading = document.createElement("h2"), detail = document.createElement("p");
    heading.textContent = analysisView === "compiler" ? latestCompile ? "This representation is unavailable" : "Inspect the compiled model" : "Start with your Clafer model";
    detail.textContent = analysisView === "compiler" ? latestCompile ? "See Problems and Output for this compilation. Other representations may still be available." : "Compile once, then choose any representation. Source and compiler messages stay visible." : "Edit the source or open a .cfr file, choose bounds, then run a batch. Results stay with this document.";
    empty.append(heading, detail); host.append(empty); return;
  }
  if (analysisView === "compiler" && compiled) {
    if (retainedAfterFailure) { const notice = document.createElement("p"); notice.className = "result-summary"; notice.textContent = "The latest compilation did not produce this representation. Showing the previous successful artifact."; host.append(notice); }
    renderCompiler(host, compiled, artifact => {
      button("download-artifact").onclick = () => download(artifact.text, artifact.name, artifact.mediaType);
    });
  } else if (analysisView === "matrix" || analysisView === "compare" || analysisView === "bubble" || analysisView === "parallel" || analysisView === "spider") {
    const pending = document.createElement("p"); pending.className = "result-summary";
    pending.textContent = "Waiting for the captured model metadata. Raw Results and Output remain available."; host.append(pending);
  } else if (run.result?.kind === "solve" || run.result?.kind === "load-model" || run.session) {
    const status = document.createElement("p"); status.className = "result-summary"; status.textContent = describe(run); host.append(status);
    records.slice(page * 50, (page + 1) * 50).forEach((record, i) => {
      const section = document.createElement("section"), heading = document.createElement("h3"), pre = document.createElement("pre");
      heading.textContent = `${record.kind === "trace" ? "Trace" : "Instance"} ${page * 50 + i + 1}`;
      const captured = run.session?.records[page * 50 + i];
      const imported = importedOrigin(run, page * 50 + i + 1);
      if (imported) heading.textContent += ` · imported from ${imported.name} · not solver-verified`;
      if (captured) heading.textContent += ` · bounds ${captured.boundsRevision}`;
      pre.textContent = record.json; section.append(heading, pre); host.append(section);
    });
  }
}
button("previous-results").onclick = () => { if (pagedRun) pagesByRun.set(pagedRun, Math.max(0, (pagesByRun.get(pagedRun) ?? 0) - 1)); render(); };
button("next-results").onclick = () => { if (pagedRun) pagesByRun.set(pagedRun, (pagesByRun.get(pagedRun) ?? 0) + 1); render(); };
function download(text: string | Uint8Array, name: string, type = "text/plain"): void {
  const url = URL.createObjectURL(new Blob([typeof text === "string" ? text : new Uint8Array(text)], { type }));
  const link = document.createElement("a"); link.href = url; link.download = name; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
async function chooseConfirmAction(title: string, message: string, action = "Replace", alternate?: string): Promise<"cancel" | "confirm" | "alternate"> {
  const dialog = element<HTMLDialogElement>("confirm");
  if (dialog.open) return "cancel";
  element("confirm-title").textContent = title; element("confirm-message").textContent = message;
  button("confirm-accept").textContent = action;
  const altButton = button("confirm-alternate");
  altButton.hidden = !alternate;
  if (alternate) altButton.textContent = alternate;
  dialog.returnValue = "cancel"; dialog.showModal();
  return new Promise(resolve => dialog.addEventListener("close", () => {
    resolve(dialog.returnValue === "confirm" ? "confirm" : dialog.returnValue === "alternate" && alternate ? "alternate" : "cancel");
  }, { once: true }));
}
async function confirmAction(title: string, message: string, action = "Replace"): Promise<boolean> {
  return (await chooseConfirmAction(title, message, action)) === "confirm";
}
async function acceptOpen(proposal: OpenProposal, allowAlternate = true): Promise<boolean> {
  const { destination } = proposal;
  let chosen = proposal;
  if (proposal.requiresConfirmation) {
    const alt = allowAlternate ? workspace.proposeAlternate(proposal.id) : null;
    const slotLabel = destination.slot === "draft" ? "Draft" : "Reference";
    const altSlotLabel = alt?.destination.slot === "reference" ? "Reference" : "Draft";
    const altLabel = alt ? `${alt.requiresConfirmation ? "Replace" : "Open in"} ${altSlotLabel}` : undefined;
    const message = alt
      ? `Open ${proposal.title} here? Replacing ${destination.slot} clears its source history and results and cancels active work, or ${alt.requiresConfirmation ? "replace" : "open in"} ${altSlotLabel} to keep ${slotLabel}.`
      : `Open ${proposal.title} here? The destination's source history and results will be replaced, and its active work will be cancelled.`;
    const decision = await chooseConfirmAction(`Replace ${labels[destination.tool]} ${destination.slot}?`, message, allowAlternate ? `Replace ${slotLabel}` : "Replace", altLabel);
    if (decision === "cancel") {
      workspace.cancelOpen(proposal.id);
      if (alt) workspace.cancelOpen(alt.id);
      return false;
    }
    if (decision === "alternate" && alt) {
      workspace.cancelOpen(proposal.id);
      chosen = alt;
    } else if (alt) {
      workspace.cancelOpen(alt.id);
    }
  }
  const opened = workspace.open(chosen.id, chosen.requiresConfirmation);
  if (opened === "stale") { notify("The destination changed while confirmation was open. Open or copy the model again."); return false; }
  notify(`Opened ${chosen.title} in ${labels[chosen.destination.tool]} ${chosen.destination.slot}.`);
  writeRoute(); lastResultsKey = ""; render();
  return true;
}

function writeClipboardFallback(text: string): boolean {
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.append(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  } catch { return false; }
}
async function writeClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; }
  } catch { /* fallback for plain HTTP contexts */ }
  return writeClipboardFallback(text);
}

// [impl->req~catalogues-routes~1]
async function copyClipboardText(text: string, label: string): Promise<void> {
  if (await writeClipboard(text)) notify(`${label} copied: ${text}`);
  else notify(`${label}: ${text}`);
}

select("example-select").onchange = () => {
  selectedExampleByTool.set(workspace.active.tool, select("example-select").value);
  render();
};
button("copy-example-url").onclick = () => safe(async () => {
  const tool = workspace.active.tool, file = select("example-select").value;
  if (!file) return;
  await copyClipboardText(exampleUrl(location.origin, basePath, tool, file), "Example URL");
});
button("copy-example-import").onclick = () => safe(async () => {
  const tool = workspace.active.tool, file = select("example-select").value;
  if (!file) return;
  await copyClipboardText(exampleImportDirective(tool, file), "Import directive");
});
let exampleRequest: string | undefined;
button("load-example").onclick = () => safe(async () => {
  const tool = workspace.active.tool, file = select("example-select").value;
  const entry = findExample(tool, file);
  if (!entry) return;
  if (exampleRequest) workspace.cancelLoad(exampleRequest);
  const slot = workspace.active.slot;
  const request = workspace.prepareOpen({ tool, slot });
  exampleRequest = request;
  notify(`Loading ${entry.label}…`);
  try {
    const fetchText = async (targetFile: string): Promise<string> => {
      const response = await fetch(exampleUrl(location.origin, basePath, tool, targetFile));
      if (!response.ok) throw new Error(`Could not load example ${targetFile} (${response.status})`);
      return response.text();
    };
    if (entry.kind === "model") {
      const text = await fetchText(entry.file);
      const proposal = workspace.proposeLoaded(request, { title: entry.file, entry: entry.file, files: { [entry.file]: text } });
      if (!proposal) { notify("The destination changed while the example was loading. Load the example again."); return; }
      await acceptOpen(proposal);
      return;
    }
    const paired = entry.pairedModel!;
    const [modelText, dataText] = await Promise.all([fetchText(paired), fetchText(entry.file)]);
    const proposal = workspace.proposeLoaded(request, { title: paired, entry: paired, files: { [paired]: modelText } });
    if (!proposal) { notify("The destination changed while the dataset was loading. Load the example again."); return; }
    if (!await acceptOpen(proposal)) return;
    const operation = workspace.begin("load-model", "json");
    viewByDocument.set(operation.source.documentId, "matrix");
    lastResultsKey = ""; render();
    const ok = await executeOperation(workspace, client, operation);
    const loaded = workspace.document(operation.ticket)?.runs.find(r => r.ticket.operationId === operation.ticket.operationId);
    if (!ok || loaded?.result?.kind !== "load-model" || loaded.result.value.status !== "loaded") {
      throw new Error(loaded?.error ?? (loaded?.result?.kind === "load-model" ? loaded.result.value.message : null) ?? "Could not load paired model metadata");
    }
    const count = workspace.appendData(operation.ticket, entry.file, dataText);
    notify(`Loaded ${paired} and appended ${count} instances from ${entry.file}; feasibility and optimality were not verified.`);
    lastResultsKey = ""; render();
  } finally {
    workspace.cancelLoad(request);
    if (exampleRequest === request) exampleRequest = undefined;
  }
});

// [impl->req~shell-editor~1]
root.querySelectorAll<HTMLButtonElement>("[data-tool]").forEach(b => b.addEventListener("click", () => changeTool(b.dataset.tool as Tool)));
root.querySelectorAll<HTMLButtonElement>("[data-slot]").forEach(b => b.addEventListener("click", () => {
  workspace.selectSource(b.dataset.slot as "draft" | "reference"); writeRoute(); lastResultsKey = ""; render();
}));
button("open-source").onclick = () => {
  if (openRequest) workspace.cancelLoad(openRequest);
  openRequest = workspace.prepareOpen({ tool: workspace.active.tool, slot: workspace.active.slot });
  input("file").value = ""; input("file").click();
};
input("file").addEventListener("cancel", () => { if (openRequest) workspace.cancelLoad(openRequest); openRequest = undefined; });
input("file").onchange = () => safe(async () => {
  const file = input("file").files?.[0], request = openRequest; openRequest = undefined;
  if (!file || !request) return;
  if (!/\.cfr$/iu.test(file.name) || file.size > 2 * 1024 * 1024) { workspace.cancelLoad(request); throw new Error("Choose a .cfr file no larger than 2 MiB."); }
  const text = await file.text();
  const proposal = workspace.proposeLoaded(request, { title: file.name, entry: file.name, files: { [file.name]: text } });
  if (!proposal) { notify("The destination changed while the file was loading. Open the file again."); return; }
  await acceptOpen(proposal);
});
// [impl->req~saved-results~1]
button("open-saved-run").onclick = () => {
  input("saved-run-file").value = "";
  input("saved-run-file").click();
};
input("saved-run-file").onchange = () => safe(async () => {
  const file = input("saved-run-file").files?.[0];
  input("saved-run-file").value = "";
  if (!file) return;
  if (file.size > SAVED_RUN_BYTES) throw new Error("Saved run exceeds the 64 MiB import limit; existing workspace retained.");
  const bytes = await file.arrayBuffer();
  let text: string;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { throw new Error("Saved run must be valid UTF-8; existing workspace retained."); }
  const bundle = decodeSavedRun(text);
  const proposal = workspace.proposeSavedRun(bundle);
  await acceptOpen(proposal);
});
button("new-source").onclick = () => safe(() => acceptOpen(workspace.proposeOpen({ title: "Untitled", entry: "model.cfr", files: { "model.cfr": "" } }), false));
button("copy-source").onclick = () => safe(() => acceptOpen(workspace.proposeCopy({ tool: select("copy-target").value as Tool, slot: "draft" })));
button("save-source").onclick = () => {
  const captured = workspace.prepareSave(editor.file);
  download(captured.source.files[editor.file]!, editor.file.split("/").at(-1)!);
  workspace.finishSave(captured.id, true); notify(`Download started: ${captured.title}.`); render();
};
button("undo").onclick = () => editor.undo(); button("redo").onclick = () => editor.redo();
button("find-source").onclick = () => editor.find(); button("fold-source").onclick = () => editor.fold(); button("unfold-source").onclick = () => editor.unfold();
for (const key of ["scope", "limit", "maxint"]) input(key).onchange = () => safe(() => {
  if (workspace.active.tool === "optimize" && key !== "limit") {
    const id = workspace.document()!.source.documentId; requestedBounds.set(id, { ...requestedBounds.get(id), [key]: input(key).value });
  }
  if (key !== "limit" && liveSession()) {
    const id = workspace.document()!.source.documentId;
    requestedBounds.set(id, { ...requestedBounds.get(id), [key]: input(key).value }); return;
  }
  const old = workspace.document()!.settings;
  workspace.setSettings({ ...old, [key === "maxint" ? "maxInt" : key]: input(key).valueAsNumber }); notify(""); render();
});
// [impl->req~optimization-session~1]
for (const [id, key, field] of [["scope-override", "scope", "scope"], ["integer-override", "maxInt", "maxint"]] as const) input(id).onchange = () => safe(() => {
  const current = { ...workspace.document()!.settings };
  const documentId = workspace.document()!.source.documentId;
  if (input(id).checked) {
    const value = input(field).valueAsNumber, minimum = key === "scope" ? (current.backend === "z3" ? 0 : 1) : 0;
    const fallback = defaults(workspace.active.tool, current.backend)[key]!;
    const chosen = input(field).validity.valid && Number.isSafeInteger(value) && value >= minimum && value <= 2147483647 ? value : fallback;
    current[key] = chosen;
    requestedBounds.set(documentId, { ...requestedBounds.get(documentId), [field]: String(chosen) });
  } else {
    requestedBounds.set(documentId, { ...requestedBounds.get(documentId), [field]: input(field).value });
    delete current[key];
  }
  workspace.setSettings(current); notify(""); render();
});
select("backend").onchange = () => safe(() => {
  const old = workspace.document()!.settings, backend = select("backend").value as Backend;
  const base = defaults(workspace.active.tool, backend);
  const settings = { ...base, limit: old.limit, ...(backend !== "choco" && old.traceLength !== undefined ? { traceLength: old.traceLength } : {}), ...(old.scopeStrategy ? { scopeStrategy: old.scopeStrategy } : {}) };
  if (old.scope === undefined) delete settings.scope; else settings.scope = old.scope === 0 && backend !== "z3" ? base.scope! : old.scope;
  if (workspace.active.tool === "optimize" && old.backend !== "z3" && backend !== "z3") {
    if (old.maxInt === undefined) delete settings.maxInt; else settings.maxInt = old.maxInt;
  }
  workspace.setSettings(settings); notify(""); render();
});
async function run(kind: "compile" | "solve"): Promise<void> {
  const current = workspace.document()!.settings;
  const modelOnly = kind === "solve" && workspace.active.tool === "optimize" && optimizeEnabled.get(workspace.active.slot) === false;
  if (!liveSession() && !modelOnly) {
    if (workspace.active.tool === "optimize") {
      const { scope: _scope, maxInt: _maxInt, ...settings } = current;
      workspace.setSettings({ ...settings, ...(input("scope-override").checked ? { scope: input("scope").valueAsNumber } : {}),
        ...(current.backend !== "z3" && input("integer-override").checked ? { maxInt: input("maxint").valueAsNumber } : {}) });
    } else workspace.setSettings({ ...current, scope: input("scope").valueAsNumber, limit: input("limit").valueAsNumber,
      ...(["choco", "alloy"].includes(current.backend) ? { maxInt: input("maxint").valueAsNumber } : {}) });
  }
  const operation = workspace.begin(kind === "compile" ? "compile-all" : modelOnly ? "load-model" : "session", select("format").value as CompilerFormat,
    kind === "solve" && !modelOnly && workspace.active.tool === "optimize" ? { useCache: cacheEnabled.get(workspace.active.slot) ?? false } : {});
  if (kind === "compile") analysisView = operation.reloadTarget ? viewByDocument.get(operation.source.documentId) ?? (operation.ticket.tool === "ide" ? "text" : "matrix") : "compiler";
  else analysisView = operation.ticket.tool === "ide" ? solutionViewByDocument.get(operation.source.documentId) ?? "text" : "matrix";
  viewByDocument.set(operation.source.documentId, analysisView);
  notify(""); lastResultsKey = ""; render();
  if (operation.kind === "session") {
    requestedBounds.delete(operation.source.documentId);
    await startSession(operation);
  } else await executeOperation(workspace, client, operation);
  const completed = workspace.document(operation.ticket)?.runs.find(run => run.ticket.operationId === operation.ticket.operationId);
  if (kind === "compile") {
    const reload = workspace.beginReload(operation.ticket);
    if (reload) { render(); await startSession(reload); }
  }
  if (completed?.error || (completed?.result?.kind === "compile-all" && completed.result.value.status !== "complete")) notify(`${labels[operation.ticket.tool]} ${operation.ticket.slot}: ${describe(completed)}`);
  render();
}
// [impl->req~optimization-cache~1]
input("use-cache").onchange = () => { cacheEnabled.set(workspace.active.slot, input("use-cache").checked); render(); };
// [impl->req~model-data~1]
input("run-optimization").onchange = () => { optimizeEnabled.set(workspace.active.slot, input("run-optimization").checked); render(); };
button("add-instances").onclick = () => {
  const run = analysisRun(); if (!canAppendData(run)) return;
  dataTarget = run!.ticket; input("saved-data").click();
};
input("saved-data").addEventListener("cancel", () => { dataTarget = null; });
input("saved-data").onchange = () => safe(async () => {
  const file = input("saved-data").files?.[0], target = dataTarget; input("saved-data").value = ""; dataTarget = null;
  if (!file || !target) return;
  if (file.size > DATA_BYTES) throw new Error("Saved data exceeds the 64 MiB import limit");
  const bytes = await file.arrayBuffer();
  let text: string;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { throw new Error("Saved data must be valid UTF-8; previous results are retained"); }
  const count = workspace.appendData(target, file.name, text);
  notify(`${labels[target.tool]} ${target.slot}: added ${count} instances from ${file.name}; feasibility and optimality were not verified.`); render();
});
button("compile").onclick = () => safe(() => run("compile")); button("run").onclick = () => safe(() => run("solve"));
button("cancel").onclick = () => { workspace.document()!.runs.filter(run => run.kind !== "session").forEach(run => workspace.cancel(run.ticket)); render(); };
// [impl->req~assertion-dock~1]
function showWitness(run: RunView, ordinal: number, view: "text" | "graph"): void {
  if (sessionRun()?.ticket.operationId !== run.ticket.operationId) { notify("This check belongs to an earlier loaded session."); return; }
  const id = run.source.documentId;
  viewByDocument.set(id, view); solutionViewByDocument.set(id, view); render();
  solutionPanels.get(run.ticket.operationId)?.selectOrdinal(ordinal);
}
function showAssertionSource(run: RunView, a: AssertionDeclaration): void {
  const current = workspace.document()!.source;
  if (current.documentId === run.source.documentId && current.revision === run.source.revision && Object.hasOwn(current.files, a.file)) {
    editor.selectFile(a.file); render(); editor.editor.gotoLine(a.line, a.column - 1, true); editor.editor.focus(); return;
  }
  const body = showOverlay(`Assertion source · captured revision ${run.ticket.revision}`);
  const text = run.source.files[a.file] ?? run.session?.closure?.files.find(file => file.id === a.file)?.text;
  const label = document.createElement("p"); label.textContent = `${a.file}:${a.line}:${a.column} · read-only source used by this check`; body.append(label);
  if (text === undefined) { body.append("Captured source is unavailable. Inspect Output for the native location."); return; }
  const pre = document.createElement("pre"); pre.className = "diagnostic-source";
  text.split("\n").forEach((line, index) => { const row = document.createElement("span"); row.textContent = `${index + 1}  ${line}\n`; if (index + 1 >= a.line && index + 1 <= a.endLine) row.className = "diagnostic-line"; pre.append(row); });
  body.append(pre); pre.querySelector(".diagnostic-line")?.scrollIntoView({ block: "center" });
}
input("check-line").oninput = () => assertionLines.set(workspace.document()!.source.documentId, input("check-line").value);
for (const [fieldId, triggerId] of [["check-line", "check-line-run"], ["scope", "set-scope"], ["scope-step", "inc-scope"], ["maxint", "set-maxint"]] as const) {
  input(fieldId).addEventListener("keydown", event => {
    if (event.key !== "Enter") return;
    const trigger = button(triggerId);
    if (!trigger.hidden && !trigger.disabled) { event.preventDefault(); trigger.click(); }
  });
}
for (const id of ["check-all", "check-line-run"]) button(id).onclick = () => safe(async () => {
  const run = sessionRun(); if (!run) return;
  const value = input("check-line").value, line = id === "check-all" || value.trim() === "" ? null : input("check-line").valueAsNumber;
  if (line !== null && !Number.isSafeInteger(line)) throw new Error("Choose an integer native line, or leave it blank for all assertions.");
  viewByDocument.set(run.source.documentId, "assertions"); render(); assertionPanels.get(run.ticket.operationId)?.followLatest();
  await solverAction({ kind: "check", line }, run);
});
// [impl->req~runtime-model~1]
button("clafer-model").onclick = () => safe(async () => {
  const run = sessionRun(); if (!run) return;
  viewByDocument.set(run.source.documentId, "runtime-model"); render(); modelPanels.get(run.ticket.operationId)?.followLatest();
  await solverAction({ kind: "clafer-model" }, run);
});
// [impl->req~session-reload~1]
// [impl->req~configuration-reset~1]
button("reload-model").onclick = () => safe(async () => {
  const run = sessionRun(); if (!run) return;
  const operation = workspace.beginLoadedReload(run.ticket); render(); await startSession(operation);
});
button("next").onclick = () => safe(() => solverAction(workspace.active.tool === "optimize" ? { kind: "optimize" } : { kind: "next", count: input("limit").valueAsNumber }));
for (const kind of ["stop", "quit", "kill"] as const) button(kind).onclick = () => safe(() => solverAction({ kind }, kind === "stop" ? pendingReload() ?? sessionRun() : sessionRun()));
button("reconnect").onclick = () => safe(async () => {
  for (const run of [pendingReload(), sessionRun()]) if (run?.session?.connection === "disconnected") await solverClients.get(run.ticket.operationId)?.reconnect();
});
button("set-scope").onclick = () => safe(() => solverAction({ kind: "default-scope", value: input("scope").valueAsNumber }));
input("scope-step").onchange = () => { const id = workspace.document()!.source.documentId; requestedBounds.set(id, { ...requestedBounds.get(id), step: input("scope-step").value }); };
button("inc-scope").onclick = () => safe(() => solverAction({ kind: "increment-global", delta: input("scope-step").valueAsNumber }));
button("set-maxint").onclick = () => safe(() => solverAction({ kind: "max-int", value: input("maxint").valueAsNumber }));
root.querySelectorAll<HTMLElement>("[data-view]").forEach(b => b.onclick = () => {
  const id = workspace.document()!.source.documentId, next = b.dataset.view!;
  const previous = viewByDocument.get(id) ?? analysisView;
  if (workspace.active.tool === "optimize" && (splitByDocument.get(id) ?? false) && isCoordinatedView(next) && isCoordinatedView(previous)) {
    const currentSecond = splitSecondByDocument.get(id) ?? defaultSplitPartner(previous);
    if (next === currentSecond) splitSecondByDocument.set(id, previous);
  }
  viewByDocument.set(id, next);
  if (next !== "compiler" && next !== "assertions" && next !== "runtime-model") solutionViewByDocument.set(id, next);
  lastResultsKey = ""; render();
});
button("split-view").onclick = () => {
  const id = workspace.document()!.source.documentId;
  const next = !((splitByDocument.get(id) ?? false) && isCoordinatedView(analysisView));
  splitByDocument.set(id, next);
  if (next && !isCoordinatedView(analysisView)) viewByDocument.set(id, "bubble");
  if (next && !splitSecondByDocument.has(id)) {
    const primary = isCoordinatedView(viewByDocument.get(id) ?? analysisView) ? (viewByDocument.get(id) ?? analysisView) as CoordinatedView : "bubble";
    splitSecondByDocument.set(id, defaultSplitPartner(primary));
  }
  lastResultsKey = ""; render();
};
select("split-second-view").onchange = () => {
  const id = workspace.document()!.source.documentId;
  const chosen = select("split-second-view").value as CoordinatedView;
  const currentPrimary = viewByDocument.get(id) ?? analysisView;
  const previousSecond = splitSecondByDocument.get(id) ?? defaultSplitPartner(isCoordinatedView(currentPrimary) ? currentPrimary : "matrix");
  if (chosen === currentPrimary) viewByDocument.set(id, previousSecond);
  splitSecondByDocument.set(id, chosen);
  lastResultsKey = ""; render();
};
input("solution-diff").onchange = () => { diffByDocument.set(workspace.document()!.source.documentId, input("solution-diff").checked); render(); };
select("format").onchange = () => {
  const id = workspace.document()!.source.documentId;
  formatByDocument.set(id, select("format").value); viewByDocument.set(id, "compiler"); render();
};
button("copy-output").onclick = () => safe(async () => {
  if (await writeClipboard(output.text())) notify("Output copied.");
  else notify("Could not copy output automatically; select text in Output or use Save.");
});
button("save-output").onclick = () => download(output.text(), "clafer-output.txt");
button("clear-output").onclick = () => safe(async () => {
  const doc = workspace.document()!;
  if (await confirmAction("Clear displayed output?", "Retained run results and diagnostics remain available. This clears only the visible console.", "Clear")) {
    if (workspace.document()!.source.documentId !== doc.source.documentId) { notify("The active source changed; output was kept."); return; }
    output.clear(workspace.document()!); notify("Displayed output cleared.");
  }
});
button("widen-source").onclick = () => layout.emphasize("source"); button("widen-analysis").onclick = () => layout.emphasize("analysis");
button("expand-output").onclick = () => layout.emphasize("output"); button("restore-layout").onclick = () => layout.restore();

// [impl->req~shell-layout~1]
// [impl->req~scale-accessibility~1]
function overlayFocusables(): HTMLElement[] {
  const overlay = element("overlay");
  if (overlay.hidden) return [];
  return [...overlay.querySelectorAll<HTMLElement>(
    'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [tabindex]:not([tabindex="-1"])',
  )].filter(node => !node.closest("[hidden]") && node.getClientRects().length > 0);
}
function closeOverlay(restoreFocus = true): void {
  updateBoundsOverlay = null;
  element("overlay").hidden = true;
  const target = focusedBeforeOverlay;
  focusedBeforeOverlay = null;
  if (!restoreFocus || !target) return;
  if (target.isConnected) target.focus();
  else if ("dataset" in target && target.dataset.matrixFocus) element("results").querySelector<HTMLElement>(`[data-matrix-focus="${CSS.escape(target.dataset.matrixFocus)}"]`)?.focus({ preventScroll: true });
}
function showOverlay(title: string): HTMLElement {
  updateBoundsOverlay = null;
  if (element("overlay").hidden) focusedBeforeOverlay = document.activeElement instanceof HTMLElement || document.activeElement instanceof SVGElement ? document.activeElement : null;
  element("overlay-title").textContent = title; element("overlay-body").replaceChildren(); element("overlay").hidden = false;
  button("close-overlay").focus(); return element("overlay-body");
}
// [impl->req~session-dock~1]
// [impl->req~session-declarations~1]
button("bounds").onclick = () => {
  const captured = sessionRun(); if (!captured) return;
  const body = showOverlay(`Solver scopes · ${captured.ticket.slot} · revision ${captured.ticket.revision}`);
  body.innerHTML = `<div class="scope-toolbar"><label title="Search declaration paths or exact native UIDs">Find <input id="scope-search" type="search" aria-label="Find scope" placeholder="Path or UID"></label><label>Step <input id="named-step" type="number" value="1"></label><button id="refresh-bounds">Refresh</button></div><p id="scope-status" role="status" hidden></p><div class="scope-toolbar"><button id="scope-previous">Previous</button><span id="scope-page"></span><button id="scope-next">Next page</button></div><table class="scope-table"><thead><tr><th>Declaration · UID</th><th title="Effective bounds reported by the native solver">Actual</th><th>Requested</th><th>Actions</th></tr></thead><tbody id="scope-rows"></tbody></table>`;
  let page = 0, key = "";
  const refresh = () => {
    const run = workspace.document(captured.ticket)?.runs.find(run => run.ticket.operationId === captured.ticket.operationId), view = run?.session, snapshot = view?.snapshot;
    const ready = liveSession(run) && view?.connection === "connected" && snapshot?.state === "ready" && !workspace.document(captured.ticket)?.pendingReloadId;
    button("refresh-bounds").disabled = !ready;
    element("scope-status").textContent = run ? describeSession(run) : "The source was replaced";
    element("scope-status").hidden = Boolean(ready);
    const bounds = snapshot?.generation.bounds;
    body.querySelectorAll<HTMLButtonElement>("[data-scope-action]").forEach(b => b.disabled = !ready || !bounds);
    if (!bounds) return;
    const metadata = snapshot?.generation.declarations;
    if (metadata?.error) { element("scope-status").hidden = false; element("scope-status").textContent += ` · Declaration paths unavailable: ${metadata.error}`; }
    const names = new Map(metadata?.declarations.map(d => [d.uid, d]) ?? []);
    const query = input("scope-search").value.toLowerCase();
    const entries = Object.entries(bounds.named).filter(([uid]) => [uid, names.get(uid)?.path.join(" :: ") ?? ""].some(text => text.toLowerCase().includes(query)));
    page = Math.min(page, Math.max(0, Math.ceil(entries.length / 50) - 1));
    const nextKey = JSON.stringify([bounds, metadata, input("scope-search").value, page]);
    if (key === nextKey) return;
    key = nextKey;
    element("scope-page").textContent = entries.length ? `${page * 50 + 1}–${Math.min(entries.length, (page + 1) * 50)} of ${entries.length}` : "No matching declarations";
    button("scope-previous").disabled = page === 0; button("scope-next").disabled = (page + 1) * 50 >= entries.length;
    const rows = element("scope-rows"); rows.replaceChildren();
    for (const [uid, value] of entries.slice(page * 50, (page + 1) * 50)) {
      const row = document.createElement("tr"), name = document.createElement("th"), effective = document.createElement("td"), field = document.createElement("td"), actions = document.createElement("td");
      const declaration = names.get(uid), nativeId = document.createElement("small");
      name.scope = "row"; name.textContent = declaration ? `${declaration.abstract ? "abstract " : ""}${declaration.path.join(" :: ")}` : "Native scope · no declaration mapping";
      nativeId.textContent = uid; nativeId.title = uid; name.append(nativeId); effective.textContent = String(value);
      const requested = document.createElement("input"); requested.type = "number"; requested.min = "0"; requested.value = String(value); requested.setAttribute("aria-label", `Requested scope for ${uid}`); field.append(requested);
      let setButton!: HTMLButtonElement;
      for (const [text, action] of [["Set", () => ({ kind: "named-scope" as const, uid, value: requested.valueAsNumber })], ["Inc", () => ({ kind: "increment-scope" as const, uid, delta: input("named-step").valueAsNumber })]] as const) {
        const control = document.createElement("button"); control.textContent = text; control.dataset.scopeAction = uid; control.disabled = !ready;
        control.setAttribute("aria-label", `${text} scope for ${uid}`); control.onclick = () => safe(() => solverAction(action(), captured)); actions.append(control);
        if (text === "Set") setButton = control;
      }
      requested.addEventListener("keydown", event => { if (event.key === "Enter" && !setButton.disabled) { event.preventDefault(); setButton.click(); } });
      row.append(name, effective, field, actions); rows.append(row);
    }
  };
  input("scope-search").oninput = () => { page = 0; refresh(); };
  button("scope-previous").onclick = () => { page--; refresh(); };
  button("scope-next").onclick = () => { page++; refresh(); };
  button("refresh-bounds").onclick = () => safe(() => solverAction({ kind: "bounds" }, captured));
  updateBoundsOverlay = refresh; refresh();
};
button("close-overlay").onclick = () => closeOverlay();
window.addEventListener("keydown", event => {
  const overlay = element("overlay");
  if (overlay.hidden || element<HTMLDialogElement>("confirm").open) return;
  if (event.key === "Escape") { event.preventDefault(); closeOverlay(); return; }
  if (event.key === "Tab") {
    const items = overlayFocusables();
    if (!items.length) return;
    const first = items[0]!, last = items.at(-1)!, active = document.activeElement as HTMLElement | null;
    if (event.shiftKey) {
      if (!active || !overlay.contains(active) || active === first) { event.preventDefault(); last.focus(); }
    } else if (!active || !overlay.contains(active) || active === last) {
      event.preventDefault(); first.focus();
    }
  }
});
// [impl->req~compiler-diagnostics~1]
button("problems").onclick = () => {
  const body = showOverlay("Compiler problems"), run = workspace.document()!.runs.findLast(run => run.result?.kind === "compile" || run.result?.kind === "compile-all");
  if (!run?.result) { body.textContent = "Compile this document to see diagnostics."; return; }
  const diagnostics = diagnosticsFor(run);
  const summary = document.createElement("p"); summary.textContent = `Revision ${run.ticket.revision}${run.matchesCurrentSource ? "" : " · the editor has newer edits"}. ${diagnostics.length ? "Native diagnostic locations:" : "No compiler diagnostics reported."}`; body.append(summary);
  for (const diagnostic of diagnostics) {
    const section = document.createElement("section"), message = document.createElement("p");
    message.textContent = `${diagnostic.severity}: ${diagnostic.message}`; section.append(message);
    if (diagnostic.file && diagnostic.line && diagnostic.column) {
      const file = diagnostic.file, jump = document.createElement("button");
      jump.textContent = `${file}:${diagnostic.line}:${diagnostic.column}`;
      jump.onclick = () => {
        const current = workspace.document()!.source;
        if (current.documentId === run.source.documentId && current.revision === run.source.revision && Object.hasOwn(current.files, file)) {
          closeOverlay(); editor.selectFile(file); render(); editor.editor.gotoLine(diagnostic.line!, diagnostic.column! - 1, true); editor.editor.focus();
        } else {
          const snapshot = showOverlay(`Captured source · revision ${run.ticket.revision}`);
          const text = run.source.files[file] ?? (run.result?.kind === "compile-all" ? run.result.value.closure?.files.find(source => source.id === file)?.text : undefined);
          if (text === undefined) {
            snapshot.textContent = `The compiler reported ${file}:${diagnostic.line}:${diagnostic.column}. This remote import was not captured; its current contents may differ from this run.`;
          } else {
            const label = document.createElement("p"); label.textContent = `${file} · read-only source used by this compilation`; snapshot.append(label);
            const pre = document.createElement("pre"); pre.className = "diagnostic-source";
            text.split("\n").forEach((line, i) => { const row = document.createElement("span"); row.textContent = `${i + 1}  ${line}\n`; if (i + 1 === diagnostic.line) row.className = "diagnostic-line"; pre.append(row); });
            snapshot.append(pre); pre.querySelector(".diagnostic-line")?.scrollIntoView({ block: "center" });
          }
        }
      }; section.prepend(jump);
    }
    body.append(section);
  }
};
// [impl->req~source-imports~1]
select("source-file").onchange = () => { editor.selectFile(select("source-file").value); render(); };
button("source-files").onclick = showSourceFiles;
function showSourceFiles(): void {
  const doc = workspace.document()!, target = workspace.active, id = doc.source.documentId;
  const body = showOverlay("Files and imports");
  body.innerHTML = `<h3>Local source bundle</h3><p>Compile and Run use the entry file and its imports. Select a file to edit it; each keeps its own editor history.</p><label class="field">Entry file<select id="source-entry"></select></label><label class="field">Original model URL (relative import base)<input id="import-base" type="url" placeholder="https://…/model.cfr"></label><button id="apply-source-options">Apply source options</button><div class="bundle-actions"><button id="open-folder">Open folder…</button><button id="save-bundle">Save bundle</button></div><label class="field">New companion file<input id="new-file-name" placeholder="parts/base.cfr"></label><button id="add-file">Add file</button><button id="remove-file">Remove current file…</button><h3>Open a URL</h3><label class="field">Model URL<input id="source-url" type="url" placeholder="https://…/model.cfr"></label><button id="load-url">Open URL</button><button id="cancel-url">Cancel URL load</button><h3>Captured imports</h3><div id="captured-imports"></div>`;
  for (const name of Object.keys(doc.source.files)) { const option = document.createElement("option"); option.value = name; option.textContent = name; select("source-entry").append(option); }
  select("source-entry").value = doc.source.entry; input("import-base").value = doc.source.importBase ?? "";
  const current = () => { const active = workspace.document(target); if (active?.source.documentId !== id) throw new Error("This source was replaced. Reopen Files and imports."); return active; };
  button("apply-source-options").onclick = () => safe(() => { current(); workspace.setSourceOptions(select("source-entry").value, input("import-base").value, target); closeOverlay(); notify("Source options updated."); render(); });
  button("add-file").onclick = () => safe(() => { current(); const name = input("new-file-name").value.trim(); workspace.addFile(name, "", target); editor.selectFile(name); closeOverlay(); notify(`Added ${name}.`); render(); });
  button("remove-file").onclick = () => safe(async () => {
    const captured = current().source, file = editor.file;
    if (file === captured.entry) throw new Error("Choose another entry file before removing this one");
    if (!await confirmAction(`Remove ${file}?`, "The file will be removed from this source bundle. Existing captured runs keep their source.", "Remove")) return;
    if (current().source.revision !== captured.revision) throw new Error("Source changed while confirming; the file was kept");
    workspace.removeFile(file, target); closeOverlay(); render();
  });
  button("save-bundle").onclick = () => {
    const saved = workspace.prepareSave();
    download(encodeBundle({ ...saved.source, title: saved.title }), `${saved.source.entry.split("/").at(-1)!.replace(/\.cfr$/, "")}-sources.zip`, "application/zip");
    workspace.finishSave(saved.id, true); notify("Source bundle download started. Extract it and use Open folder to restore its entry and import base."); render();
  };
  button("open-folder").onclick = () => {
    if (folderRequest) workspace.cancelLoad(folderRequest);
    folderRequest = workspace.prepareOpen({ tool: workspace.active.tool, slot: workspace.active.slot });
    input("folder").value = ""; input("folder").click();
  };
  button("load-url").onclick = () => safe(async () => {
    const url = input("source-url").value.trim();
    if (urlLoad) { workspace.cancelLoad(urlLoad.request); urlLoad.controller.abort(); }
    const loading = { controller: new AbortController(), request: workspace.prepareOpen({ tool: workspace.active.tool, slot: workspace.active.slot }) };
    urlLoad = loading; notify("Loading model URL…");
    try {
      const loaded = await client.loadSourceUrl(url, { signal: loading.controller.signal, onOutput: () => {} });
      const proposal = workspace.proposeLoaded(loading.request, loaded);
      if (!proposal) throw new Error("The destination changed while the URL was loading. Open it again.");
      closeOverlay(); await acceptOpen(proposal);
    } finally { workspace.cancelLoad(loading.request); if (urlLoad === loading) urlLoad = undefined; }
  });
  button("cancel-url").onclick = () => { if (urlLoad) { workspace.cancelLoad(urlLoad.request); urlLoad.controller.abort(); } };
  const compilation = doc.runs.findLast(run => (run.result?.kind === "compile-all" && run.result.value.closure && run.result.value.outputs.some(output => output.format === "json" && output.artifact !== null)) || (run.result?.kind === "load-model" && run.result.value.status === "loaded"));
  const captured = element("captured-imports");
  const closure = compilation?.result?.kind === "compile-all" || compilation?.result?.kind === "load-model" ? compilation.result.value.closure : null;
  if (!compilation || !closure) captured.textContent = "Compile or Load model to capture the complete local/URL import set. Each Compile refreshes imports. Solving the same revision reuses its latest successful capture.";
  else {
    const summary = document.createElement("p"); summary.textContent = `Captured for revision ${compilation.ticket.revision}${compilation.matchesCurrentSource ? "" : " · source has newer edits"}. Compile refreshes the imports; Run reuses this capture while the source revision matches.`; captured.append(summary);
    appendCapturedSources(captured, closure.files);
  }
}
function appendCapturedSources(parent: HTMLElement, files: readonly CapturedSource[]): void {
  for (const file of files) {
    const detail = document.createElement("details"), label = document.createElement("summary");
    label.textContent = file.id; detail.append(label); parent.append(detail);
    detail.ontoggle = () => {
      if (detail.open && !detail.querySelector("pre")) { const pre = document.createElement("pre"); pre.textContent = file.text; detail.append(pre); }
    };
  }
}
input("folder").addEventListener("cancel", () => { if (folderRequest) workspace.cancelLoad(folderRequest); folderRequest = undefined; });
input("folder").onchange = () => safe(async () => {
  const request = folderRequest; folderRequest = undefined; if (!request) return;
  try {
    const loaded = await readFolder([...(input("folder").files ?? [])]);
    const body = showOverlay("Open source bundle"), label = document.createElement("label"), chooser = document.createElement("select"), open = document.createElement("button");
    chooser.id = "bundle-entry"; label.className = "field"; label.append("Entry file", chooser);
    for (const name of Object.keys(loaded.files)) { const option = document.createElement("option"); option.value = name; option.textContent = name; chooser.append(option); }
    chooser.value = loaded.entry; open.id = "accept-bundle"; open.textContent = "Open bundle"; body.append(label, open);
    open.onclick = () => safe(async () => {
      const proposal = workspace.proposeLoaded(request, { ...loaded, entry: chooser.value });
      if (!proposal) throw new Error("The destination changed while the folder was loading. Open it again.");
      closeOverlay(); await acceptOpen(proposal);
    });
  } catch (error) { workspace.cancelLoad(request); throw error; }
});
button("run-details").onclick = () => {
  const body = showOverlay("Run details"), runs = workspace.document()!.runs;
  if (!runs.length) { body.textContent = "No operations have run for this document."; return; }
  [...runs].reverse().forEach(run => {
    const section = document.createElement("section"), heading = document.createElement("h3"), detail = document.createElement("p"), pre = document.createElement("pre");
    heading.textContent = `${run.savedRun ? "Saved run" : run.reloadFrom ? "Reload" : run.kind.startsWith("compile") ? "Compile" : run.kind === "load-model" ? "Load model" : "Solve"} · ${run.ticket.slot} · revision ${run.ticket.revision}`;
    detail.textContent = describe(run);
    pre.textContent = run.savedRun
      ? `Source: ${run.source.entry}\nRestored from saved run (no solver started)\nMembership: ${run.savedRun.membership}\nOriginal run: ${run.savedRun.originalRunId} · revision ${run.savedRun.originalRevision}\nOriginal backend: ${run.savedRun.backend ?? "model-only"}\nOriginal outcome: ${run.savedRun.outcome}\nExported: ${new Date(run.savedRun.exportedAt).toLocaleString()}\nOriginal toolchain revision: ${run.savedRun.originalToolchainRevision}${run.savedRun.effectiveBounds ? `\nCaptured effective bounds: ${JSON.stringify(run.savedRun.effectiveBounds)}` : ""}${run.matchesCurrentSource ? "" : "\nThe editor contains a newer revision."}`
      : run.kind === "load-model" ? `Source: ${run.source.entry}\nModel-only analysis; no solver run\nToolchain: ${TOOLCHAIN.version}` : run.kind.startsWith("compile") ? `Source: ${run.source.entry}\nRepresentation: ${run.result?.kind === "compile-all" ? "All representations" : run.result?.kind === "compile" ? run.result.value.artifacts[0]?.label ?? run.result.value.format : "pending"}\nRequested scope inference: ${run.settings.scopeStrategy ?? "native / source default"}\nToolchain: ${TOOLCHAIN.version}${run.matchesCurrentSource ? "" : "\nThe editor contains a newer revision."}` : `Source: ${run.source.entry}\nRequested backend: ${run.settings.backend}\nScope: ${run.settings.scope ?? "native/source"}\n${run.ticket.tool === "optimize" ? "Search: full front at fixed bounds" : `Batch limit: ${run.settings.limit}`}\nToolchain: ${TOOLCHAIN.version}${run.matchesCurrentSource ? "" : "\nThe editor contains a newer revision."}`;
    const generation = run.session?.snapshot?.generation, reload = run.session?.snapshot?.reload;
    if (run.kind === "session" && run.settings.backend === "z3") pre.textContent += `\nRequested time per solver check: ${run.settings.solverTimeoutMs === undefined ? "native/source default" : `${run.settings.solverTimeoutMs} ms`}\nRequested encoding time limit: ${run.settings.encodingTimeoutMs === undefined ? "native/source default" : `${run.settings.encodingTimeoutMs} ms`}`;
    if (generation?.cache) {
      pre.textContent += `\nCache: ${generation.cache.status}${generation.cache.message ? ` · ${generation.cache.message}` : ""}`;
      if (generation.cache.origin) pre.textContent += `\nOriginal optimization: ${new Date(generation.cache.origin.completedAt).toLocaleString()} · run ${generation.cache.origin.identity.runId} · revision ${generation.cache.origin.identity.revision} · ${generation.backend}\nNo solver was started for this cache hit; source/import contents and settings match the original run.`;
    }
    if (generation?.interruption) pre.textContent += `\n${interruptionSummary(generation.interruption)}${generation.interruption.diagnostic ? `\nNative diagnostic: ${generation.interruption.diagnostic}` : ""}`;
    if (generation?.bounds) pre.textContent += `\nEffective bounds: ${JSON.stringify(generation.bounds)}`;
    if (run.reloadFrom) {
      const previous = runs.find(item => item.ticket.operationId === run.reloadFrom);
      pre.textContent += `\nReplaces: revision ${previous?.ticket.revision ?? "unknown"}\nReload: ${reload?.status ?? run.session?.connection ?? "pending"}`;
      if (generation?.launch) pre.textContent += `\nActual launch: ${generation.launch.backend}, scope ${generation.launch.scope}, inference ${generation.launch.scopeStrategy ?? "native default"}`;
      if (reload?.message) pre.textContent += `\n${reload.message}`;
    }
    const raw = document.createElement("details"), rawLabel = document.createElement("summary"), rawText = document.createElement("pre");
    rawLabel.textContent = "Raw output for this run"; rawText.textContent = run.output.map(event => event.text).join(""); raw.append(rawLabel, rawText);
    const captured = document.createElement("details"), capturedLabel = document.createElement("summary"), capturedText = document.createElement("pre");
    capturedLabel.textContent = "Source used for this run"; capturedText.textContent = run.source.files[run.source.entry]!; captured.append(capturedLabel, capturedText);
    section.append(heading, detail, pre, raw, captured);
    if (run.imported?.length) {
      const data = document.createElement("p"); data.textContent = run.imported.map(batch => `${batch.name}: ${batch.records.length} imported instances; feasibility and optimality not verified`).join(" · "); section.append(data);
    }
    if (reload?.report) {
      const report = document.createElement("details"), label = document.createElement("summary"), text = document.createElement("pre");
      label.textContent = "Scope and integer transfer";
      const { scopes, adjustments, integerChange } = reload.report;
      text.textContent = [
        ...scopes.matched.map(item => `${item.current.path.join(" / ")}: retained ${item.retained}, new-model ${item.inferred}, requested ${item.requested}`),
        ...scopes.omitted.map(item => `Not transferred: ${item.declaration?.path.join(" / ") ?? item.uid} (${item.reason})`),
        ...scopes.added.map(item => `New scope: ${item.path.join(" / ")}`),
        ...adjustments.map(item => `${item.uid}: requested ${item.requested}, effective ${item.effective ?? "unavailable"}`),
        ...(integerChange ? [`Integer domain: ${JSON.stringify(integerChange.previous)} → ${JSON.stringify(integerChange.effective)}`] : []),
      ].join("\n") || "No named scopes changed.";
      report.append(label, text); section.append(report);
    }
    const closure = run.result?.kind === "compile-all" || run.result?.kind === "solve" ? run.result.value.closure : run.imports;
    if (closure) {
      const imports = document.createElement("details"), label = document.createElement("summary");
      label.textContent = "Captured source bundle and imports"; imports.append(label);
      appendCapturedSources(imports, closure.files); section.append(imports);
    }
    body.append(section);
  });
};
// [impl->req~search-limits~1]
button("settings").onclick = () => {
  const body = showOverlay("Compiler and solver settings"), target = workspace.active, id = workspace.document()!.source.documentId;
  body.innerHTML = `<label class="field">Scope inference<select id="scope-strategy"><option value="">Model / compiler default (Fast)</option><option value="none">Disable</option><option value="simple">Fast</option></select></label><p>Scope inference is captured by the next Compile or solver load. Leave on Model / compiler default to preserve any //# OPTIONS --ss=… in source. Compiler sidecars show inferred scopes; running solver scope changes remain separate.</p><div id="startup-trace-settings" hidden><label class="field">Startup maximum trace length<input id="startup-trace-length" type="number" min="1" max="2147483647" placeholder="Native source default"></label><p>Optional override for the next Run. Leave blank to use the native source default. Change a running session with Set length beside its trace. Compile reload retains the running session’s acknowledged bound.</p></div><div id="z3-time-settings" hidden><label class="field">Time per solver check (ms)<input id="solver-timeout" type="number" min="1" max="2147483647" placeholder="Native/source default"></label><label class="field">Encoding time limit (ms)<input id="encoding-timeout" type="number" min="1" max="2147483647" placeholder="Native/source default"></label><p>Optional Z3 limits for the next Run. Blank preserves native/source settings. Without a source override, optimization defaults to 10,000 ms per solver check; encoding has no native time limit. Encoding is cooperative and does not interrupt an active solver check. The service command deadline is separate. Settings do not change a loaded session or Continue.</p></div><button id="apply-settings" class="primary">Apply settings</button>`;
  select("scope-strategy").value = workspace.document()!.settings.scopeStrategy ?? "";
  // [impl->req~temporal-dock~1]
  const settings = workspace.document()!.settings;
  const traceSettings = target.tool === "ide" && settings.backend !== "choco";
  element("z3-time-settings").hidden = settings.backend !== "z3";
  input("solver-timeout").value = settings.solverTimeoutMs === undefined ? "" : String(settings.solverTimeoutMs);
  input("encoding-timeout").value = settings.encodingTimeoutMs === undefined ? "" : String(settings.encodingTimeoutMs);
  element("startup-trace-settings").hidden = !traceSettings;
  input("startup-trace-length").value = settings.traceLength === undefined ? "" : String(settings.traceLength);
  input("startup-trace-length").max = settings.backend === "z3" ? "1000" : "2147483647";
  button("apply-settings").onclick = () => safe(() => {
    if (workspace.document(target)?.source.documentId !== id) throw new Error("This document was replaced. Reopen settings.");
    const field = input("startup-trace-length");
    if (traceSettings && !field.validity.valid) throw new Error("Choose a positive supported trace length, or leave it blank for the native default");
    const value = field.value === "" ? undefined : field.valueAsNumber;
    if (traceSettings && value !== undefined && !Number.isSafeInteger(value)) throw new Error("Choose a positive supported trace length, or leave it blank for the native default");
    const updated = workspace.document(target)!.settings;
    if (updated.backend !== settings.backend) throw new Error("The backend changed. Reopen settings.");
    const timeLimits: { solverTimeoutMs?: number; encodingTimeoutMs?: number } = {};
    if (settings.backend === "z3") for (const [id, key] of [["solver-timeout", "solverTimeoutMs"], ["encoding-timeout", "encodingTimeoutMs"]] as const) {
      const inputField = input(id);
      if (!inputField.validity.valid) throw new Error("Choose a positive time limit in milliseconds, or leave it blank for native/source settings");
      if (inputField.value === "") continue;
      if (!Number.isSafeInteger(inputField.valueAsNumber)) throw new Error("Choose a positive time limit in milliseconds, or leave it blank for native/source settings");
      timeLimits[key] = inputField.valueAsNumber;
    }
    const { traceLength, solverTimeoutMs: _solver, encodingTimeoutMs: _encoding, scopeStrategy: _strategy, ...current } = updated;
    const chosenStrategy = select("scope-strategy").value;
    workspace.setSettings({
      ...current,
      ...timeLimits,
      ...(traceSettings ? value === undefined ? {} : { traceLength: value } : traceLength === undefined ? {} : { traceLength }),
      ...(chosenStrategy === "none" || chosenStrategy === "simple" ? { scopeStrategy: chosenStrategy } : {}),
    }, target);
    closeOverlay(); notify("Compiler and solver settings updated."); render();
  });
};
function welcomeEnabled(): boolean { try { return localStorage.getItem("clafer.welcome") !== "off"; } catch { return true; } }
function showHelp(section?: "source" | "output"): void {
  const body = showOverlay("Working with Clafer");
  body.innerHTML = `<h2>Source, analysis, output.</h2><p>Write a model on the left. Compile to inspect a representation, or run a bounded batch to generate results. Compiler and solver messages remain in Output.</p><h3 id="help-source-section">Keep your work separate</h3><p>Draft and Reference have independent source histories and results. When opening a model over a non-empty Draft, choose Open in Reference to keep Draft unchanged. IDE, Configure and Optimize retain their own workspaces; use Copy source to move a model explicitly.</p><h3>Backends, formats and settings</h3><p>Backend chooses Auto (delegates to native Clafer ${TOOLCHAIN.version}: Choco for static integer/string models, Z3 for real/double, Alloy for temporal), Choco (static integer, decimal and string), Alloy (static and temporal, including Fork and Clafer Model; not Optimize) or Z3 (static, real/double, bitvector and temporal; no UI Max integer control). Compiler formats expose HTML (self-contained rendering and error diagnostics), JSON IR, Rich Explicit Clafer, Core Explicit Clafer with provenance, Alloy (.als), Model graph and CVL graph. Open Settings… to adjust scope inference (Disable, Fast or native/source default), IDE startup trace length, or Z3 per-check and encoding time limits.</p><h3>Scopes, integer bounds and results</h3><p>A batch limit ends enumeration without proving exhaustion. Scope bounds object populations; an empty result is meaningful only within the effective bounds. In a live IDE or Configure session, Set updates the default scope, Step and Inc increase all scopes together, Max integer and Set integer adjust Choco/Alloy integer bounds (omitted for Z3), and Scopes… searches and updates individual named declaration scopes by path or native UID.</p><h3>Reload after editing</h3><p>Compile reloads the session captured when compilation starts. Current results remain visible while scopes and integer settings are restored. Cancel reload keeps the old session; Quit or Kill also stops its pending replacement. Editing or switching documents does not redirect a reload. Run details records transferred, new and omitted scopes. Reload output includes provisional startup results. In IDE and Configure, the Reload button reloads the loaded source with preserved scopes and settings, including when the editor has newer edits; use Compile to load edits. Configure resets to an empty matrix after restoration; press Get instances to generate again. Feature choices, removals and display state reset, while compatible value filters remain with transfer details.</p><h3>Inspect IDE solutions</h3><p>Text and Graph show the same retained solution. Diff defaults on and uses native comparison: structure between static instances, identity between consecutive trace states. Select an older solution to pause Follow latest; enable it to resume following new results. Text, DOT and SVG downloads use the selected full/Diff view. Raw Results and Output preserve native JSON and messages. Rendering cancellation does not stop enumeration.</p><h3>Temporal exploration</h3><p>For temporal models, Fork keeps the states before the chosen zero-based state; Next configuration asks for another time-invariant configuration. These commands use the active trace. When reading an older trace, Return to active trace makes that target explicit. Set length starts new bounds; previous traces retain their original bounds, and Next generates a new active trace. No alternative for a fork or configuration is separate from exhaustion of ordinary enumeration. The startup override is in Settings; static models omit trace controls.</p><h3>Check assertions</h3><p>Check all uses the loaded model, including when the editor has newer edits. Check line preserves native selection: Choco/Alloy match local spans across source files, while Z3 uses starting lines in the combined model. Blank or non-positive means all. The Assertions view retains each check and its bounds; Text/Graph opens its matching witness. Witnesses do not replace the active trace used by Fork. No counterexample within bounds is not an unbounded proof, and an infeasible model makes those results vacuous. Quit waits for a check to finish; Kill interrupts it and retains completed output.</p><h3>Loaded Clafer Model</h3><p>For a loaded Alloy IDE or Configure session, Clafer Model prints its native source lines, scopes and unsat markings in Output and retains the report in Loaded model. Reading or downloading a report does not advance search. Reports keep their original bounds after settings or source edits. Missing unsat markings do not establish feasibility; Compiler contains the separate compilation exports.</p><h3>Configure batches</h3><p>Run generates the requested batch; Get instances appends another batch to the same loaded model. Batch progress counts received records for that request. Retained totals and matching matrix variants are separate. Feature/value filters and removed variants stay in place while results append. Stop finishes the current search and keeps the solver ready; Quit waits and closes it, while Kill interrupts. Constraints copies or downloads Require/Exclude choices from the loaded model; paste them at top level, Compile and Get instances. Value filters remain separate. Ambiguous and reference-traversing paths require a manual constraint. Static configurations have no states. Temporal configuration searches at length one; an empty search does not establish infeasibility at longer lengths.</p><h3>Saved optimization data</h3><p>Uncheck Run optimization and use Load model to establish a static model without solving. Add instances appends native JSON .data records, legacy text .data files or compatible saved runs to that captured model, including when the editor has newer edits. Native text does not escape multiline strings: use native JSON or a paired saved run for string-valued models, or JSON-quoted legacy strings after =. Each complete file is checked before any records are added; failure keeps the previous analysis. Imported records have unknown provenance and do not establish feasibility, optimality or a complete Pareto front. Finish or Quit a live optimization before adding files.</p><h3>Matrix, exports and examples</h3><p>Matrix Find uses case-insensitive OR across space- or comma-separated terms matching feature names, full paths, UIDs and matching valued cells. Matrix filters features (Any/Require/Exclude), reference values (case-sensitive regex with semicolon OR), exact numeric ranges and sorting without calling the solver or changing source. Reset filters clears feature, value, objective and Variant ID filters while keeping search, expansion, sort, removals and selection intact. Removing a variant hides it from the working set while retaining the original record; Undo removal restores its position and identity. Distinct dims uniform rows across all matching variants across every page without deleting variants. Export… chooses explicitly between All retained, Working, Matching and (in Optimize) Selected records, exporting lossless .data or a self-contained paired .clafer-run.json bundle that reopens via Open saved run… without starting a solver. Each tool provides its own example catalogue with Load, deployment-prefix-aware URL and //# OPTIONS --import=Examples/… Import actions.</p><h3>Optimize and Split View</h3><p>Optimize searches the full static Pareto front using Auto, Choco or Z3. Override scope and integer bounds explicitly, or uncheck each override to use native/source settings. The reported effective bounds belong to the retained front. Objectives shows every native goal, expression and min/max direction. Bubble, Parallel, Spider, Compare and Matrix share live hover, selection and exact filters; on desktop widths, toggle Split to view two coordinated Optimize views side by side (for example Bubble + Parallel or Bubble + Matrix). Stop finishes the current point; Continue resumes the same search. Quit or Kill retains completed points as a partial result unless exhaustion was already established. Models without objectives enumerate feasible instances. Compile inspects edited source without replacing an optimization; use a new Optimize run for changes.</p><h3 id="help-output-section">Arrange the workspace and Output</h3><p>Drag a divider or focus it and use arrow keys. Widen and Expand keep source and Output present. Restore layout resets pane sizes. In Output, Follow tails new messages (scrolling or selecting text pauses Follow automatically), Copy copies displayed text, Save downloads it, Clear… clears the displayed log after confirmation without erasing Run details, and Expand gives Output more vertical space.</p><p>Find: Ctrl/Cmd+F in the editor. Undo/redo remain specific to each source. Close this panel with Escape.</p><label class="check"><input id="welcome-preference" type="checkbox">Show this help on startup</label><p><a href="https://gsdlab.github.io/clafer-website/" target="_blank" rel="noopener">Clafer documentation</a></p>`;
  if (section) element(`help-${section}-section`).scrollIntoView({ block: "start" });
  input("welcome-preference").checked = welcomeEnabled();
  input("welcome-preference").onchange = () => { try { localStorage.setItem("clafer.welcome", input("welcome-preference").checked ? "on" : "off"); } catch { notify("The browser could not save this preference."); } };
}
button("help").onclick = () => showHelp();
button("source-help").onclick = () => showHelp("source");
button("output-help").onclick = () => showHelp("output");
function restoreRoute(): void {
  const result = workspace.restoreRoute(location.hash);
  if (result !== "restored") { if (location.hash) notify(result === "missing-reference" ? "This session has no Reference for that route. Open the model again." : "Unknown workspace route."); writeRoute(true); }
  lastResultsKey = ""; render();
}
// [impl->req~catalogues-routes~1]
function isUntouchedStartupDraft(tool: Tool): boolean {
  const doc = workspace.document({ tool, slot: "draft" });
  if (!doc || doc.dirty || doc.source.revision !== 0 || doc.runs.length > 0) return false;
  const entries = Object.entries(doc.source.files);
  if (entries.length !== 1) return false;
  const [name, text] = entries[0]!;
  if (tool === "ide") return name === initialIdeSource.entry && text === initialIdeSource.files[initialIdeSource.entry];
  return text === "";
}
async function loadIncomingModelLink(rawUrl: string, targetTool: Tool): Promise<void> {
  let resolvedUrl: string;
  try { resolvedUrl = new URL(rawUrl, location.href).href; }
  catch { notify(`Could not load linked model: invalid URL "${rawUrl}".`); return; }
  const untouched = isUntouchedStartupDraft(targetTool);
  const initialSlot: "draft" | "reference" = untouched ? "draft" : "reference";
  const controller = new AbortController();
  const request = workspace.prepareOpen({ tool: targetTool, slot: initialSlot });
  urlLoad = { controller, request };
  notify(`Loading linked model from ${resolvedUrl}…`);
  try {
    const loaded = await client.loadSourceUrl(resolvedUrl, { signal: controller.signal, onOutput: () => {} });
    const proposal = workspace.proposeLoaded(request, loaded);
    if (proposal) {
      if (initialSlot === "draft" && untouched) {
        const result = workspace.open(proposal.id, true);
        if (result === "opened") {
          notify(`Opened linked model ${loaded.title} from ${resolvedUrl} in ${labels[targetTool]} draft.`);
          writeRoute(true); lastResultsKey = ""; render();
          return;
        }
      } else {
        await acceptOpen(proposal, false);
        return;
      }
    }
    // Draft changed while the incoming link was loading: preserve Draft and open in Reference.
    const fallback = workspace.proposeOpen(loaded, { tool: targetTool, slot: "reference" });
    if (!fallback.requiresConfirmation) {
      workspace.open(fallback.id, false);
      notify(`Opened linked model ${loaded.title} from ${resolvedUrl} in ${labels[targetTool]} reference (Draft preserved).`);
      writeRoute(true); lastResultsKey = ""; render();
    } else {
      await acceptOpen(fallback, false);
    }
  } catch (error) {
    notify(`Could not load linked model (${resolvedUrl}): ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    workspace.cancelLoad(request);
    if (urlLoad?.request === request) urlLoad = undefined;
  }
}
window.addEventListener("popstate", restoreRoute);
window.addEventListener("hashchange", restoreRoute);
window.addEventListener("beforeunload", event => { if (workspace.shouldWarnBeforeLeaving || urlLoad) { event.preventDefault(); event.returnValue = ""; } });
const entryRoute = resolveEntryRoute(location.pathname, location.search, location.hash, basePath);
if (entryRoute.tool && (entryRoute.isLegacyAlias || !location.hash)) {
  workspace.selectTool(entryRoute.tool);
  writeRoute(true);
  lastResultsKey = ""; render();
} else {
  restoreRoute();
}
if (entryRoute.claferFileURL) {
  void loadIncomingModelLink(entryRoute.claferFileURL, entryRoute.tool ?? workspace.active.tool);
} else if (welcomeEnabled()) {
  showHelp();
}
// [impl->req~deployment-rollout~1]
void fetch(`${apiBase}/api/version`, { cache: "no-store" })
  .then(res => res.ok ? res.json() : null)
  .then((info: { workbench?: { version?: string }; toolchain?: { version?: string; revision?: string; compiler?: string | null; solver?: string | null } } | null) => {
    if (!info?.toolchain) return;
    const parts = [
      info.workbench?.version ? `Workbench ${info.workbench.version}` : "",
      info.toolchain.compiler ?? `Clafer ${info.toolchain.version ?? TOOLCHAIN.version}`,
      info.toolchain.solver ?? "",
      info.toolchain.revision ? `rev ${info.toolchain.revision.slice(0, 12)}` : "",
    ].filter(Boolean);
    const summary = parts.join(" · ");
    const badge = root.querySelector<HTMLElement>(".version");
    if (badge) badge.title = summary;
    const outputVersion = document.getElementById("output-version");
    if (outputVersion) {
      outputVersion.textContent = info.toolchain.compiler && info.toolchain.solver ? `· ${info.toolchain.compiler} | ${info.toolchain.solver}` : "";
      outputVersion.title = summary;
    }
  })
  .catch(() => { /* Keep static version indicator if offline. */ });
