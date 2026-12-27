import "./style.css";
import { Workspace } from "../workspace/workspace.ts";
import type { OpenProposal, RunView } from "../workspace/workspace.ts";
import type { Backend, CapturedSource, CompileResult, CompilerDiagnostic, CompilerFormat, SolverSettings, Tool } from "../toolchain/contract.ts";
import { TOOLCHAIN } from "../toolchain/contract.ts";
import { defaults } from "../toolchain/commands.ts";
import { NativeClient } from "../client/native-client.ts";
import { executeOperation } from "../workspace/operations.ts";
import { renderCompiler } from "./compiler-view.ts";
import { encodeBundle, readFolder } from "./source-bundle.ts";
import { SourceEditor } from "./editor.ts";
import { OutputConsole } from "./console.ts";
import { installLayout } from "./layout.ts";

const root = document.querySelector<HTMLElement>("#app")!;
root.innerHTML = `
<header class="header"><a class="brand" href="https://gsdlab.github.io/clafer-website/" target="_blank" rel="noopener">Clafer <span>Workbench</span></a>
<nav aria-label="Clafer tools"><button data-tool="ide" aria-pressed="true">IDE</button><button data-tool="configure" aria-pressed="false">Configure</button><button data-tool="optimize" aria-pressed="false">Optimize</button></nav>
<span class="spacer"></span><span class="version">0.6.2</span><button id="help">Help</button></header>
<div class="filebar"><button id="new-source">New</button><button id="open-source">Open model…</button><input id="file" type="file" accept=".cfr" hidden>
<button id="source-files">Files &amp; imports…</button><input id="folder" type="file" webkitdirectory multiple hidden>
<label class="check"><input id="replace-draft" type="checkbox" checked>Replace Draft</label><button id="save-source">Save source</button>
<span class="divider"></span><label>Copy source to <select id="copy-target" aria-label="Copy source destination"><option value="configure">Configure</option><option value="optimize">Optimize</option><option value="ide">IDE</option></select></label><button id="copy-source">Copy…</button>
<span class="spacer"></span><button id="restore-layout">Restore layout</button></div>
<div id="notice" class="notice" role="status" aria-live="polite"></div>
<main class="main"><div class="workspace"><div class="left">
<section class="source" aria-label="Clafer source"><div class="panelhead"><strong id="filename">Model</strong><span class="spacer"></span><button id="find-source">Find</button><button id="fold-source">Fold</button><button id="unfold-source">Unfold</button><button id="widen-source" title="Give source more space">Widen</button></div>
<div class="source-tabs" role="group" aria-label="Source document"><button data-slot="draft" aria-pressed="true">Draft</button><button data-slot="reference" aria-pressed="false" disabled>Reference</button><span class="spacer"></span><button id="undo" aria-label="Undo source edit">Undo</button><button id="redo" aria-label="Redo source edit">Redo</button></div>
<label id="source-file-row" class="source-file-row" hidden>File <select id="source-file"></select><span id="entry-file-label" class="muted"></span></label><div id="editor" class="editor"></div><div class="source-foot"><span id="source-state"></span><button id="source-help" class="text-button">Source help</button></div></section>
<section class="controls" aria-label="Compiler and solver"><div class="panelhead"><strong>Compiler &amp; solver</strong><span class="spacer"></span><button id="settings">Settings…</button></div>
<div class="control-body"><div class="control-row"><label>Backend <select id="backend"><option value="auto">Auto</option><option value="choco">Choco</option><option value="alloy">Alloy</option><option value="z3">Z3</option></select></label><button id="compile">Compile</button><button id="run" class="primary">Run</button><button id="cancel" disabled>Cancel</button></div>
<div class="control-row"><label>Scope <input id="scope" type="number" min="1" value="1"></label><label>Batch limit <input id="limit" type="number" min="1" value="1"></label><label id="integer-label" hidden>Max integer <input id="maxint" type="number"></label></div>
<div id="run-state" class="run-state" role="status">Ready</div></div></section></div>
<div id="source-resizer" class="resizer vertical" tabindex="0" role="separator" aria-label="Resize source and analysis" aria-orientation="vertical" aria-valuemin="20" aria-valuemax="75" aria-valuenow="34"></div>
<section class="analysis" aria-label="Analysis workspace"><div class="panelhead"><strong id="mode-title">Instance generation</strong><span class="spacer"></span><button id="problems">Problems</button><button id="run-details">Run details…</button><button id="widen-analysis">Widen</button></div>
<div class="analysis-toolbar"><div role="group" aria-label="Analysis view"><button data-view="solutions" aria-pressed="true">Results</button><button data-view="compiler" aria-pressed="false">Compiler</button></div><span class="spacer"></span><label>Format <select id="format"><option value="json">JSON IR</option><option value="clafer">Rich Explicit Clafer</option><option value="core">Core Explicit Clafer</option><option value="alloy">Alloy</option><option value="html">HTML</option><option value="graph">Model graph</option><option value="cvlgraph">CVL graph</option></select></label></div>
<div class="result-origin"><span id="result-origin">No run yet</span><span class="spacer"></span><button id="download-artifact" hidden>Download artifact</button></div>
<div id="result-pages" class="result-pages" hidden><button id="previous-results">Previous</button><span id="result-page-label"></span><button id="next-results">Next</button></div>
<div id="results" class="results" tabindex="0" aria-label="Analysis results"></div>
<aside id="overlay" class="overlay" aria-label="Workspace information" hidden><div class="panelhead"><strong id="overlay-title"></strong><span class="spacer"></span><button id="close-overlay" aria-label="Close panel">Close</button></div><div id="overlay-body" class="overlay-body"></div></aside>
</section></div>
<div id="output-resizer" class="resizer horizontal" tabindex="0" role="separator" aria-label="Resize output" aria-orientation="horizontal" aria-valuemin="120" aria-valuemax="600" aria-valuenow="190"></div>
<section class="output" aria-label="Output"><div class="panelhead"><strong>Output</strong><button id="output-help" aria-label="Output help">?</button><span id="output-source" class="muted"></span><span class="spacer"></span><label class="check"><input id="follow" type="checkbox" checked>Follow</label><button id="copy-output">Copy</button><button id="save-output">Save</button><button id="clear-output">Clear…</button><button id="expand-output">Expand</button></div><div id="output-body" class="output-body"></div></section></main>
<footer><span id="footer-target">Draft</span><span>Clafer 0.6.2 · local workspace</span></footer>
<dialog id="confirm"><form method="dialog"><h2 id="confirm-title">Replace source?</h2><p id="confirm-message"></p><div class="dialog-actions"><button value="cancel" autofocus>Cancel</button><button id="confirm-accept" value="confirm" class="primary">Replace</button></div></form></dialog>`;

const element = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const input = (id: string) => element<HTMLInputElement>(id);
const select = (id: string) => element<HTMLSelectElement>(id);
const button = (id: string) => element<HTMLButtonElement>(id);
const workspace = new Workspace({ title: "Device.cfr", entry: "Device.cfr", files: { "Device.cfr": "Device\n  wireless ?\n" } });
let scheduled = false, analysisView = "solutions", lastResultsKey = "", focusedBeforeOverlay: HTMLElement | null = null;
const viewByDocument = new Map<string, string>();
const formatByDocument = new Map<string, string>();
const pagesByRun = new Map<string, number>();
let pagedRun: string | undefined;
let openRequest: string | undefined;
let folderRequest: string | undefined;
let urlLoad: { controller: AbortController; request: string } | undefined;
const editor = new SourceEditor(workspace, element("editor"), schedule);
const output = new OutputConsole(element("output-body"), input("follow"));
const layout = installLayout(root);
const client = new NativeClient(location.origin, workspace.sessionId, schedule);
const labels: Record<Tool, string> = { ide: "IDE", configure: "Configure", optimize: "Optimize" };
function notify(message: string): void { element("notice").textContent = message; }
function schedule(): void { if (!scheduled) { scheduled = true; requestAnimationFrame(() => { scheduled = false; render(); }); } }
function writeRoute(replace = false): void {
  if (location.hash !== workspace.route()) history[replace ? "replaceState" : "pushState"]({}, "", workspace.route());
}
function changeTool(tool: Tool): void { workspace.selectTool(tool); closeOverlay(); writeRoute(); lastResultsKey = ""; render(); }
function safe(action: () => void | Promise<void>): void { try { Promise.resolve(action()).catch(error => notify(error instanceof Error ? error.message : String(error))); } catch (error) { notify(error instanceof Error ? error.message : String(error)); } }

// [impl->req~shell-layout~1]
// [impl->req~shell-console~1]
function describe(run: RunView | undefined): string {
  if (!run) return "Ready";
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
function render(): void {
  const doc = workspace.document()!, target = workspace.active;
  editor.activate();
  const latestCompile = doc.runs.findLast(run => run.result?.kind === "compile" || run.result?.kind === "compile-all");
  const diagnostics = diagnosticsFor(latestCompile);
  button("problems").textContent = `Problems${diagnostics.length ? ` (${diagnostics.length})` : ""}`;
  editor.editor.session.setAnnotations(latestCompile?.matchesCurrentSource ? diagnostics.filter(d => d.file === editor.file && d.line && d.column).map(d => ({
    row: d.line! - 1, column: d.column! - 1, text: d.message, type: d.severity,
  })) : []);
  analysisView = viewByDocument.get(doc.source.documentId) ?? "solutions";
  select("format").value = formatByDocument.get(doc.source.documentId) ?? "json";
  root.querySelectorAll<HTMLButtonElement>("[data-tool]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.tool === target.tool)));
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
    if (document.activeElement !== input(key)) input(key).value = value === undefined ? "" : String(value);
  }
  element("integer-label").hidden = !["choco", "alloy"].includes(doc.settings.backend);
  button("run").textContent = target.tool === "ide" ? "Run" : target.tool === "configure" ? "Generate batch" : "Optimize batch";
  const active = doc.runs.filter(run => run.status === "running" || run.status === "stopping");
  button("cancel").disabled = !active.some(run => run.status === "running");
  element("run-state").textContent = describe(active.at(-1) ?? doc.runs.at(-1));
  button("undo").disabled = !editor.editor.session.getUndoManager().hasUndo();
  button("redo").disabled = !editor.editor.session.getUndoManager().hasRedo();
  output.render(doc);
  const documentIds = new Set((["ide", "configure", "optimize"] as const).flatMap(tool =>
    (["draft", "reference"] as const).flatMap(slot => { const item = workspace.document({ tool, slot }); return item ? [item.source.documentId] : []; })));
  output.retain(documentIds);
  for (const state of [viewByDocument, formatByDocument]) for (const id of state.keys()) if (!documentIds.has(id)) state.delete(id);
  renderResults(doc.runs);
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
function renderResults(runs: readonly RunView[]): void {
  const format = select("format").value;
  const latestCompile = runs.findLast(run => run.result?.kind === "compile-all" || (run.result?.kind === "compile" && run.result.value.format === format));
  const current = compilerOutput(latestCompile, format);
  const retained = runs.findLast(run => compilerOutput(run, format)?.artifact != null);
  const displayCompile = current && (current.artifact !== null || current.diagnosticArtifact) ? latestCompile : retained;
  const run = analysisView === "compiler" ? displayCompile : runs.findLast(run => run.result?.kind === "solve");
  const compiled = compilerOutput(run, format);
  const retainedAfterFailure = analysisView === "compiler" && latestCompile && run && run !== latestCompile;
  element("result-origin").textContent = run ? `${retainedAfterFailure ? "Previous successful compilation · " : ""}${run.ticket.slot} · revision ${run.ticket.revision}${run.matchesCurrentSource ? "" : " · source has newer edits"}` : "No result for this document";
  const records = run?.result?.kind === "solve" ? run.result.value.records : [];
  const page = run ? pagesByRun.get(run.ticket.operationId) ?? 0 : 0;
  pagedRun = run?.ticket.operationId;
  element("result-pages").hidden = analysisView !== "solutions" || records.length <= 50;
  button("previous-results").disabled = page === 0;
  button("next-results").disabled = (page + 1) * 50 >= records.length;
  element("result-page-label").textContent = `${page * 50 + 1}–${Math.min((page + 1) * 50, records.length)} of ${records.length} results`;
  const key = `${workspace.document()!.source.documentId}:${analysisView}:${format}:${run?.ticket.operationId}:${latestCompile?.ticket.operationId}:${page}`;
  if (key === lastResultsKey) return;
  lastResultsKey = key;
  const host = element("results"); host.replaceChildren();
  root.querySelectorAll<HTMLElement>("[data-view]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.view === analysisView)));
  button("download-artifact").hidden = analysisView !== "compiler" || !compiled;
  if (!run || !run.result) {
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
  } else if (run.result.kind === "solve") {
    const status = document.createElement("p"); status.className = "result-summary"; status.textContent = describe(run); host.append(status);
    run.result.value.records.slice(page * 50, (page + 1) * 50).forEach((record, i) => {
      const section = document.createElement("section"), heading = document.createElement("h3"), pre = document.createElement("pre");
      heading.textContent = `${record.kind === "trace" ? "Trace" : "Instance"} ${page * 50 + i + 1}`;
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
async function confirmAction(title: string, message: string, action = "Replace"): Promise<boolean> {
  const dialog = element<HTMLDialogElement>("confirm");
  if (dialog.open) return false;
  element("confirm-title").textContent = title; element("confirm-message").textContent = message;
  button("confirm-accept").textContent = action; dialog.returnValue = "cancel"; dialog.showModal();
  return new Promise(resolve => dialog.addEventListener("close", () => resolve(dialog.returnValue === "confirm"), { once: true }));
}
async function acceptOpen(proposal: OpenProposal): Promise<void> {
  const { destination } = proposal;
  if (proposal.requiresConfirmation && !await confirmAction(`Replace ${labels[destination.tool]} ${destination.slot}?`,
    `Open ${proposal.title} here? The destination's source history and results will be replaced, and its active work will be cancelled.`)) {
    workspace.cancelOpen(proposal.id); return;
  }
  const opened = workspace.open(proposal.id, proposal.requiresConfirmation);
  if (opened === "stale") { notify("The destination changed while confirmation was open. Open or copy the model again."); return; }
  notify(`Opened ${proposal.title} in ${labels[destination.tool]} ${destination.slot}.`);
  writeRoute(); lastResultsKey = ""; render();
}

// [impl->req~shell-editor~1]
root.querySelectorAll<HTMLButtonElement>("[data-tool]").forEach(b => b.addEventListener("click", () => changeTool(b.dataset.tool as Tool)));
root.querySelectorAll<HTMLButtonElement>("[data-slot]").forEach(b => b.addEventListener("click", () => {
  workspace.selectSource(b.dataset.slot as "draft" | "reference"); writeRoute(); lastResultsKey = ""; render();
}));
button("open-source").onclick = () => {
  if (openRequest) workspace.cancelLoad(openRequest);
  openRequest = workspace.prepareOpen({ tool: workspace.active.tool, slot: input("replace-draft").checked ? "draft" : "reference" });
  input("file").value = ""; input("file").click();
};
input("file").addEventListener("cancel", () => { if (openRequest) workspace.cancelLoad(openRequest); openRequest = undefined; });
input("file").onchange = () => safe(async () => {
  const file = input("file").files?.[0], request = openRequest; openRequest = undefined;
  if (!file || !request) return;
  if (!file.name.endsWith(".cfr") || file.size > 2 * 1024 * 1024) { workspace.cancelLoad(request); throw new Error("Choose a .cfr file no larger than 2 MiB."); }
  const text = await file.text();
  const proposal = workspace.proposeLoaded(request, { title: file.name, entry: file.name, files: { [file.name]: text } });
  if (!proposal) { notify("The destination changed while the file was loading. Open the file again."); return; }
  await acceptOpen(proposal);
});
button("new-source").onclick = () => safe(() => acceptOpen(workspace.proposeOpen({ title: "Untitled", entry: "model.cfr", files: { "model.cfr": "" } })));
button("copy-source").onclick = () => safe(() => acceptOpen(workspace.proposeCopy({ tool: select("copy-target").value as Tool, slot: "draft" })));
button("save-source").onclick = () => {
  const captured = workspace.prepareSave(editor.file);
  download(captured.source.files[editor.file]!, editor.file.split("/").at(-1)!);
  workspace.finishSave(captured.id, true); notify(`Download started: ${captured.title}.`); render();
};
button("undo").onclick = () => editor.undo(); button("redo").onclick = () => editor.redo();
button("find-source").onclick = () => editor.find(); button("fold-source").onclick = () => editor.fold(); button("unfold-source").onclick = () => editor.unfold();
for (const key of ["scope", "limit", "maxint"]) input(key).onchange = () => safe(() => {
  const old = workspace.document()!.settings;
  workspace.setSettings({ ...old, [key === "maxint" ? "maxInt" : key]: Number(input(key).value) }); notify(""); render();
});
select("backend").onchange = () => safe(() => {
  const old = workspace.document()!.settings, backend = select("backend").value as Backend;
  workspace.setSettings({ ...defaults(workspace.active.tool, backend), scope: old.scope ?? 1, limit: old.limit, ...(old.scopeStrategy ? { scopeStrategy: old.scopeStrategy } : {}) }); notify(""); render();
});
async function run(kind: "compile" | "solve"): Promise<void> {
  const current = workspace.document()!.settings;
  workspace.setSettings({ ...current, scope: Number(input("scope").value), limit: Number(input("limit").value),
    ...(["choco", "alloy"].includes(current.backend) ? { maxInt: Number(input("maxint").value) } : {}) });
  const operation = workspace.begin(kind === "compile" ? "compile-all" : kind, select("format").value as CompilerFormat);
  if (kind === "compile") analysisView = "compiler";
  else analysisView = "solutions";
  viewByDocument.set(operation.source.documentId, analysisView);
  notify(""); lastResultsKey = ""; render();
  await executeOperation(workspace, client, operation);
  const completed = workspace.document(operation.ticket)?.runs.find(run => run.ticket.operationId === operation.ticket.operationId);
  if (completed?.error || (completed?.result?.kind === "compile-all" && completed.result.value.status !== "complete")) notify(`${labels[operation.ticket.tool]} ${operation.ticket.slot}: ${describe(completed)}`);
  render();
}
button("compile").onclick = () => safe(() => run("compile")); button("run").onclick = () => safe(() => run("solve"));
button("cancel").onclick = () => { workspace.document()!.runs.forEach(run => workspace.cancel(run.ticket)); render(); };
root.querySelectorAll<HTMLElement>("[data-view]").forEach(b => b.onclick = () => { viewByDocument.set(workspace.document()!.source.documentId, b.dataset.view!); lastResultsKey = ""; render(); });
select("format").onchange = () => {
  const id = workspace.document()!.source.documentId;
  formatByDocument.set(id, select("format").value); viewByDocument.set(id, "compiler"); render();
};
button("copy-output").onclick = () => safe(async () => { await navigator.clipboard.writeText(output.text()); notify("Output copied."); });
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
function closeOverlay(): void {
  element("overlay").hidden = true;
  focusedBeforeOverlay?.focus(); focusedBeforeOverlay = null;
}
function showOverlay(title: string): HTMLElement {
  if (element("overlay").hidden) focusedBeforeOverlay = document.activeElement as HTMLElement;
  element("overlay-title").textContent = title; element("overlay-body").replaceChildren(); element("overlay").hidden = false;
  button("close-overlay").focus(); return element("overlay-body");
}
button("close-overlay").onclick = closeOverlay;
window.addEventListener("keydown", event => { if (event.key === "Escape" && !element("overlay").hidden) closeOverlay(); });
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
    folderRequest = workspace.prepareOpen({ tool: workspace.active.tool, slot: input("replace-draft").checked ? "draft" : "reference" });
    input("folder").value = ""; input("folder").click();
  };
  button("load-url").onclick = () => safe(async () => {
    const url = input("source-url").value.trim();
    if (urlLoad) { workspace.cancelLoad(urlLoad.request); urlLoad.controller.abort(); }
    const loading = { controller: new AbortController(), request: workspace.prepareOpen({ tool: workspace.active.tool, slot: input("replace-draft").checked ? "draft" : "reference" }) };
    urlLoad = loading; notify("Loading model URL…");
    try {
      const loaded = await client.loadSourceUrl(url, { signal: loading.controller.signal, onOutput: () => {} });
      const proposal = workspace.proposeLoaded(loading.request, loaded);
      if (!proposal) throw new Error("The destination changed while the URL was loading. Open it again.");
      closeOverlay(); await acceptOpen(proposal);
    } finally { workspace.cancelLoad(loading.request); if (urlLoad === loading) urlLoad = undefined; }
  });
  button("cancel-url").onclick = () => { if (urlLoad) { workspace.cancelLoad(urlLoad.request); urlLoad.controller.abort(); } };
  const compilation = doc.runs.findLast(run => run.result?.kind === "compile-all" && run.result.value.closure && run.result.value.outputs.some(output => output.format === "json" && output.artifact !== null));
  const captured = element("captured-imports");
  if (compilation?.result?.kind !== "compile-all" || !compilation.result.value.closure) captured.textContent = "Compile to capture the complete local/URL import set. Each Compile refreshes imports. Solving the same revision reuses its latest successful capture.";
  else {
    const summary = document.createElement("p"); summary.textContent = `Captured for revision ${compilation.ticket.revision}${compilation.matchesCurrentSource ? "" : " · source has newer edits"}. Compile refreshes the imports; Run reuses this capture while the source revision matches.`; captured.append(summary);
    appendCapturedSources(captured, compilation.result.value.closure.files);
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
    heading.textContent = `${run.kind !== "solve" ? "Compile" : "Solve"} · ${run.ticket.slot} · revision ${run.ticket.revision}`;
    detail.textContent = describe(run); pre.textContent = run.kind !== "solve" ? `Source: ${run.source.entry}\nRepresentation: ${run.result?.kind === "compile-all" ? "All representations" : run.result?.kind === "compile" ? run.result.value.artifacts[0]?.label ?? run.result.value.format : "pending"}\nRequested scope inference: ${run.settings.scopeStrategy ?? "native / source default"}\nToolchain: ${TOOLCHAIN.version}${run.matchesCurrentSource ? "" : "\nThe editor contains a newer revision."}` : `Source: ${run.source.entry}\nRequested backend: ${run.settings.backend}\nScope: ${run.settings.scope}\nBatch limit: ${run.settings.limit}\nToolchain: ${TOOLCHAIN.version}${run.matchesCurrentSource ? "" : "\nThe editor contains a newer revision."}`;
    const raw = document.createElement("details"), rawLabel = document.createElement("summary"), rawText = document.createElement("pre");
    rawLabel.textContent = "Raw output for this run"; rawText.textContent = run.output.map(event => event.text).join(""); raw.append(rawLabel, rawText);
    const captured = document.createElement("details"), capturedLabel = document.createElement("summary"), capturedText = document.createElement("pre");
    capturedLabel.textContent = "Source used for this run"; capturedText.textContent = run.source.files[run.source.entry]!; captured.append(capturedLabel, capturedText);
    section.append(heading, detail, pre, raw, captured);
    const closure = run.result?.kind === "compile-all" || run.result?.kind === "solve" ? run.result.value.closure : undefined;
    if (closure) {
      const imports = document.createElement("details"), label = document.createElement("summary");
      label.textContent = "Captured source bundle and imports"; imports.append(label);
      appendCapturedSources(imports, closure.files); section.append(imports);
    }
    body.append(section);
  });
};
button("settings").onclick = () => {
  const body = showOverlay("Compiler and solver settings"), target = workspace.active, id = workspace.document()!.source.documentId;
  body.innerHTML = `<label class="field">Scope inference<select id="scope-strategy"><option value="none">Disable</option><option value="simple">Fast</option></select></label><p>Scope inference is captured by the next Compile or solver load. Compiler sidecars show inferred scopes; running solver scope changes remain separate. Source OPTIONS are interpreted by the native compiler.</p><button id="apply-settings" class="primary">Apply settings</button>`;
  select("scope-strategy").value = workspace.document()!.settings.scopeStrategy ?? "simple";
  button("apply-settings").onclick = () => safe(() => {
    if (workspace.document(target)?.source.documentId !== id) throw new Error("This document was replaced. Reopen settings.");
    workspace.setSettings({ ...workspace.document(target)!.settings, scopeStrategy: select("scope-strategy").value as "none" | "simple" }, target);
    closeOverlay(); notify("Compiler and solver settings updated."); render();
  });
};
function welcomeEnabled(): boolean { try { return localStorage.getItem("clafer.welcome") !== "off"; } catch { return true; } }
function showHelp(section?: "source" | "output"): void {
  const body = showOverlay("Working with Clafer");
  body.innerHTML = `<h2>Source, analysis, output.</h2><p>Write a model on the left. Compile to inspect a representation, or run a bounded batch to generate results. Compiler and solver messages remain in Output.</p><h3 id="help-source-section">Keep your work separate</h3><p>Draft and Reference have independent source histories and results. Turning off Replace Draft loads a file into Reference. IDE, Configure and Optimize retain their own workspaces; use Copy source to move a model explicitly.</p><h3>Bounds and results</h3><p>A batch limit ends enumeration without proving exhaustion. Auto lets the native tool select a supported backend. Scope bounds object populations; an empty result is meaningful only within the effective bounds.</p><h3 id="help-output-section">Arrange the workspace</h3><p>Drag a divider or focus it and use arrow keys. Widen and Expand keep source and Output present. Restore layout resets pane sizes. Reading or selecting Output pauses Follow.</p><p>Find: Ctrl/Cmd+F in the editor. Undo/redo remain specific to each source. Close this panel with Escape.</p><label class="check"><input id="welcome-preference" type="checkbox">Show this help on startup</label><p><a href="https://gsdlab.github.io/clafer-website/" target="_blank" rel="noopener">Clafer documentation</a></p>`;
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
window.addEventListener("popstate", restoreRoute);
window.addEventListener("hashchange", restoreRoute);
window.addEventListener("beforeunload", event => { if (workspace.shouldWarnBeforeLeaving || urlLoad) { event.preventDefault(); event.returnValue = ""; } });
restoreRoute();
if (welcomeEnabled()) showHelp();
