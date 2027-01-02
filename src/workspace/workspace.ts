import { ResultDataset } from "../results/store.ts";
import { analysisDataset, analysisRecords } from "../results/analysis.ts";
import type { ImportedBatch } from "../results/analysis.ts";
import { DATA_BYTES, savedData } from "../results/saved-data.ts";
import { validateSavedRun } from "../results/saved-run.ts";
import type { SavedRunBundle, SavedRunProvenance } from "../results/saved-run.ts";
import type { SessionConnection, SessionPoll, SessionView } from "../sessions/contract.ts";
import { defaults, solverArguments } from "../toolchain/commands.ts";
import { TOOLCHAIN } from "../toolchain/contract.ts";
import type { LoadedModel, CompileAllResult, SourceClosure, CompilerFormat, CompilerOptions, RawOutput, RunIdentity, SolverSettings, SolveResult, SourceDocument, Tool, CompileResult } from "../toolchain/contract.ts";

export type Slot = "draft" | "reference";
export type Target = Readonly<{ tool: Tool; slot: Slot }>;
export interface SourceContent {
  readonly title: string;
  readonly entry: string;
  readonly files: Readonly<Record<string, string>>;
  readonly importBase?: string;
}
export interface EditorView {
  readonly anchor: number;
  readonly head: number;
  readonly scrollTop: number;
  readonly scrollLeft: number;
}
export type OperationResult =
  | { readonly kind: "load-model"; readonly value: LoadedModel }
  | { readonly kind: "compile-all"; readonly value: CompileAllResult }
  | { readonly kind: "compile"; readonly value: CompileResult }
  | { readonly kind: "solve"; readonly value: SolveResult };
export type OperationKind = OperationResult["kind"] | "session";
export interface OperationTicket extends Target {
  readonly sessionId: string;
  readonly operationId: string;
  readonly documentId: string;
  readonly revision: number;
}
export interface Operation {
  readonly useCache?: boolean;
  readonly reloadTarget?: string;
  readonly reloadFrom?: string;
  readonly imports?: SourceClosure;
  readonly ticket: OperationTicket;
  readonly kind: OperationKind;
  readonly source: SourceDocument;
  readonly settings: SolverSettings;
  readonly format: CompilerFormat;
  readonly compiler: Readonly<CompilerOptions>;
  readonly signal: AbortSignal;
}
export interface RunView {
  readonly imported?: readonly ImportedBatch[];
  readonly savedRun?: SavedRunProvenance;
  readonly reloadFrom?: string;
  readonly imports?: SourceClosure;
  readonly ticket: OperationTicket;
  readonly kind: OperationKind;
  readonly source: SourceDocument;
  readonly settings: SolverSettings;
  readonly status: "running" | "stopping" | "finished" | "failed" | "superseded";
  readonly matchesCurrentSource: boolean;
  readonly output: readonly RawOutput[];
  readonly identity: RunIdentity | null;
  readonly result: OperationResult | null;
  readonly session: SessionView | null;
  readonly error: string | null;
}
export interface DocumentView {
  readonly activeAnalysisId: string | null;
  readonly activeSessionId: string | null;
  readonly pendingReloadId: string | null;
  readonly source: SourceDocument;
  readonly title: string;
  readonly dirty: boolean;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly settings: SolverSettings;
  readonly editorViews: Readonly<Record<string, EditorView>>;
  readonly runs: readonly RunView[];
}
export interface OpenProposal {
  readonly id: string;
  readonly destination: Target;
  readonly title: string;
  readonly requiresConfirmation: boolean;
  readonly reasons: readonly ("existing-source" | "unsaved-source" | "results" | "active-work")[];
}
export interface SaveCapture extends Target {
  readonly file?: string;
  readonly id: string;
  readonly sessionId: string;
  readonly source: SourceDocument;
  readonly title: string;
}
interface RunState {
  imported?: readonly ImportedBatch[];
  savedRun?: SavedRunProvenance;
  operation: Operation;
  reloadAttempted?: boolean;
  controller: AbortController;
  dispatched: boolean;
  status: RunView["status"];
  output: RawOutput[];
  identity: RunIdentity | null;
  result: OperationResult | null;
  session: SessionView | null;
  error: string | null;
}
interface DocumentState {
  id: string;
  revision: number;
  epoch: number;
  history: SourceContent[];
  position: number;
  saved: SourceContent | null;
  settings: SolverSettings;
  editorViews: Record<string, EditorView>;
  runs: Map<string, RunState>;
  lanes: Partial<Record<OperationKind | "reload" | "analysis", string>>;
}
interface ToolState { slot: Slot; draft: DocumentState; reference: DocumentState | null }
interface PendingOpen { proposal: OpenProposal; content: SourceContent; expected: string; unsaved: boolean; savedRun?: SavedRunBundle }

const tools: readonly Tool[] = ["ide", "configure", "optimize"];
const blank: SourceContent = { title: "Untitled", entry: "model.cfr", files: { "model.cfr": "" } };
function validTarget(target: Target): void {
  if (!tools.includes(target.tool) || !["draft", "reference"].includes(target.slot)) throw new TypeError("Unknown tool or source slot");
}
function contentOf(doc: DocumentState): SourceContent { return doc.history[doc.position]!; }
function sameContent(a: SourceContent | null, b: SourceContent): boolean {
  return a !== null && a.entry === b.entry && a.importBase === b.importBase &&
    Object.keys(a.files).length === Object.keys(b.files).length &&
    Object.entries(a.files).every(([name, text]) => Object.hasOwn(b.files, name) && b.files[name] === text);
}
function captureContent(content: SourceContent): SourceContent {
  if (!content.title || !Object.hasOwn(content.files, content.entry)) throw new TypeError("A titled source with an entry file is required");
  for (const [name, value] of Object.entries(content.files)) {
    if (!/\.cfr$/iu.test(name) || /[\\:\0]/.test(name) || name.split("/").some(p => !p || p === "." || p === "..") || typeof value !== "string") {
      throw new TypeError("Source files must be relative .cfr paths with text contents");
    }
  }
  if (content.importBase) {
    const url = new URL(content.importBase);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.hash) throw new TypeError("Import base must use HTTP(S) without credentials");
  }
  return Object.freeze({ ...content, files: Object.freeze({ ...content.files }) });
}
function sourceOf(doc: DocumentState): SourceDocument {
  const { title: _title, ...content } = contentOf(doc);
  return Object.freeze({ ...content, documentId: doc.id, revision: doc.revision });
}
function newDocument(content: SourceContent, settings: SolverSettings, unsaved = false): DocumentState {
  return { id: crypto.randomUUID(), revision: 0, epoch: 0, history: [content], position: 0,
    saved: unsaved ? null : content, settings, editorViews: {}, runs: new Map(), lanes: {} };
}
function isActive(run: RunState): boolean { return run.status === "running" || run.status === "stopping"; }
function freezeDeep<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) freezeDeep(child);
    Object.freeze(value);
  }
  return value;
}

/** In-memory tab session. No browser storage contains or shares running processes. */
export class Workspace {
  readonly sessionId = crypto.randomUUID();
  private selected: Tool = "ide";
  private readonly state: Record<Tool, ToolState>;
  private readonly proposals = new Map<string, PendingOpen>();
  private readonly loads = new Map<string, { destination: Target; expected: string }>();
  private readonly saves = new Map<string, { capture: SaveCapture; content: SourceContent }>();

  // [impl->req~workspace-state~1]
  constructor(initial: SourceContent = blank) {
    const content = captureContent(initial);
    this.state = Object.fromEntries(tools.map(tool => [tool, { slot: "draft",
      draft: newDocument(tool === "ide" ? content : captureContent(blank), Object.freeze(defaults(tool, "auto"))), reference: null }])) as Record<Tool, ToolState>;
  }

  get active(): Target { return Object.freeze({ tool: this.selected, slot: this.state[this.selected].slot }); }
  private find(target: Target): DocumentState | null { validTarget(target); return this.state[target.tool][target.slot]; }
  private require(target: Target): DocumentState {
    const doc = this.find(target);
    if (!doc) throw new Error("No Reference is loaded in this tool");
    return doc;
  }

  // [impl->req~workspace-state~1]
  document(target: Target = this.active): DocumentView | null {
    const doc = this.find(target);
    if (!doc) return null;
    return Object.freeze({ source: sourceOf(doc), title: contentOf(doc).title, dirty: !sameContent(doc.saved, contentOf(doc)),
      activeSessionId: doc.lanes.session ?? null,
      activeAnalysisId: doc.lanes.analysis ?? null,
      pendingReloadId: doc.lanes.reload && isActive(doc.runs.get(doc.lanes.reload)!) ? doc.lanes.reload : null,
      canUndo: doc.position > 0, canRedo: doc.position < doc.history.length - 1, settings: doc.settings,
      editorViews: Object.freeze({ ...doc.editorViews }), runs: Object.freeze([...doc.runs.values()].map(run => Object.freeze({
        ...(run.imported ? { imported: run.imported } : {}),
        ...(run.savedRun ? { savedRun: run.savedRun } : {}),
        ...(run.operation.reloadFrom ? { reloadFrom: run.operation.reloadFrom } : {}),
        ...((run.session?.closure ?? (run.result?.kind === "load-model" ? run.result.value.closure : null) ?? run.operation.imports) ? { imports: (run.session?.closure ?? (run.result?.kind === "load-model" ? run.result.value.closure : null) ?? run.operation.imports)! } : {}), ticket: run.operation.ticket, kind: run.operation.kind, source: run.operation.source, settings: run.operation.settings,
        status: run.status, matchesCurrentSource: run.operation.source.revision === doc.revision,
        output: Object.freeze([...run.output]), identity: run.identity, result: run.result, session: run.session, error: run.error,
      }))) });
  }

  selectTool(tool: Tool): void { validTarget({ tool, slot: "draft" }); this.selected = tool; }
  selectSource(slot: Slot): void {
    this.require({ tool: this.selected, slot });
    this.state[this.selected].slot = slot;
  }

  // [impl->req~workspace-state~1]
  editFile(name: string, text: string, target: Target = this.active): void {
    const doc = this.require(target), previous = contentOf(doc);
    if (!Object.hasOwn(previous.files, name)) throw new TypeError("Cannot edit a file outside this source bundle");
    if (previous.files[name] === text) return;
    const next = captureContent({ ...previous, files: { ...previous.files, [name]: text } });
    doc.history.splice(doc.position + 1);
    doc.history.push(next);
    doc.position++;
    doc.revision++;
    doc.epoch++;
  }
  // [impl->req~source-imports~1]
  addFile(name: string, text = "", target: Target = this.active): void {
    const doc = this.require(target), content = contentOf(doc);
    if (Object.hasOwn(content.files, name)) throw new Error("A source file with that path already exists");
    this.commitContent(doc, captureContent({ ...content, files: { ...content.files, [name]: text } }));
  }
  removeFile(name: string, target: Target = this.active): void {
    const doc = this.require(target), content = contentOf(doc);
    if (name === content.entry) throw new Error("Choose another entry file before removing this one");
    if (!Object.hasOwn(content.files, name)) throw new Error("This file is not in the source bundle");
    const files = { ...content.files }; delete files[name];
    this.commitContent(doc, captureContent({ ...content, files }));
  }
  setSourceOptions(entry: string, importBase: string, target: Target = this.active): void {
    const doc = this.require(target), { importBase: _old, ...content } = contentOf(doc);
    const next = captureContent({ ...content, entry, ...(importBase.trim() ? { importBase: importBase.trim() } : {}) });
    if (!sameContent(contentOf(doc), next)) this.commitContent(doc, next);
  }
  private commitContent(doc: DocumentState, next: SourceContent): void {
    doc.history.splice(doc.position + 1); doc.history.push(next); doc.position++;
    doc.revision++; doc.epoch++;
  }
  undo(target: Target = this.active): boolean { return this.moveHistory(-1, target); }
  redo(target: Target = this.active): boolean { return this.moveHistory(1, target); }
  private moveHistory(delta: number, target: Target): boolean {
    const doc = this.require(target), next = doc.position + delta;
    if (next < 0 || next >= doc.history.length) return false;
    doc.position = next;
    doc.revision++;
    doc.epoch++;
    return true;
  }
  setEditorView(file: string, view: EditorView, target: Target = this.active): void {
    const doc = this.require(target), text = contentOf(doc).files[file];
    if (text === undefined || ![view.anchor, view.head].every(n => Number.isSafeInteger(n) && n >= 0 && n <= text.length) ||
      ![view.scrollLeft, view.scrollTop].every(n => Number.isFinite(n) && n >= 0)) throw new TypeError("Invalid editor position");
    doc.editorViews[file] = Object.freeze({ ...view });
  }
  setSettings(settings: SolverSettings, target: Target = this.active): void {
    const doc = this.require(target), content = contentOf(doc);
    if (settings.tool !== target.tool) throw new TypeError("Settings belong to another tool");
    solverArguments(content.entry, ".", settings, content.importBase);
    doc.settings = Object.freeze({ ...settings });
    doc.epoch++;
  }

  // [impl->req~workspace-state~1]
  prepareSave(file?: string): SaveCapture {
    const target = this.active, doc = this.require(target);
    if (file !== undefined && !Object.hasOwn(contentOf(doc).files, file)) throw new Error("Unknown source file");
    const capture = Object.freeze({ ...target, id: crypto.randomUUID(), sessionId: this.sessionId,
      source: sourceOf(doc), title: contentOf(doc).title, ...(file ? { file } : {}) });
    this.saves.set(capture.id, { capture, content: contentOf(doc) });
    return capture;
  }
  finishSave(id: string, saved: boolean): boolean {
    const pending = this.saves.get(id);
    if (!pending) return false;
    this.saves.delete(id);
    const doc = this.find(pending.capture);
    if (!saved || doc?.id !== pending.capture.source.documentId) return false;
    doc.saved = pending.capture.file ? { ...(doc.saved ?? { ...pending.content, files: {} }),
      files: { ...doc.saved?.files, [pending.capture.file]: pending.content.files[pending.capture.file]! } } : pending.content;
    doc.epoch++;
    return true;
  }

  // [impl->req~shell-editor~1]
  prepareOpen(destination: Target): string {
    validTarget(destination);
    for (const [id, load] of this.loads) {
      if (load.destination.tool === destination.tool && load.destination.slot === destination.slot) this.loads.delete(id);
    }
    const id = crypto.randomUUID();
    this.loads.set(id, { destination: Object.freeze({ ...destination }), expected: this.stamp(destination) });
    return id;
  }
  cancelLoad(id: string): void { this.loads.delete(id); }
  proposeLoaded(id: string, content: SourceContent): OpenProposal | null {
    const load = this.loads.get(id);
    this.loads.delete(id);
    if (!load || this.stamp(load.destination) !== load.expected) return null;
    return this.proposeOpen(content, load.destination);
  }

  // [impl->req~workspace-handoff~1]
  proposeOpen(content: SourceContent, destination: Target = this.active, unsaved = false): OpenProposal {
    const captured = captureContent(content), doc = this.find(destination);
    const reasons: OpenProposal["reasons"][number][] = [];
    if (doc) {
      if (Object.values(contentOf(doc).files).some(text => text.length > 0)) reasons.push("existing-source");
      if (!sameContent(doc.saved, contentOf(doc))) reasons.push("unsaved-source");
      if ([...doc.runs.values()].some(run => run.result !== null || run.output.length > 0)) reasons.push("results");
      if ([...doc.runs.values()].some(isActive)) reasons.push("active-work");
    }
    const proposal = Object.freeze({ id: crypto.randomUUID(), destination: Object.freeze({ ...destination }),
      title: captured.title, requiresConfirmation: reasons.length > 0, reasons: Object.freeze(reasons) });
    this.proposals.set(proposal.id, { proposal, content: captured, expected: this.stamp(destination), unsaved });
    return proposal;
  }
  // [impl->req~saved-results~1]
  proposeSavedRun(bundle: SavedRunBundle, destination?: Target): OpenProposal {
    const validated = validateSavedRun(bundle);
    const target: Target = destination ? Object.freeze({ ...destination }) : Object.freeze({ tool: validated.provenance.tool, slot: this.state[validated.provenance.tool].slot });
    validTarget(target);
    const captured = captureContent(validated.source), doc = this.find(target);
    const reasons: OpenProposal["reasons"][number][] = [];
    if (doc) {
      if (Object.values(contentOf(doc).files).some(text => text.length > 0)) reasons.push("existing-source");
      if (!sameContent(doc.saved, contentOf(doc))) reasons.push("unsaved-source");
      if ([...doc.runs.values()].some(run => run.result !== null || run.output.length > 0)) reasons.push("results");
      if ([...doc.runs.values()].some(isActive)) reasons.push("active-work");
    }
    const proposal = Object.freeze({ id: crypto.randomUUID(), destination: target,
      title: captured.title, requiresConfirmation: reasons.length > 0, reasons: Object.freeze(reasons) });
    this.proposals.set(proposal.id, { proposal, content: captured, expected: this.stamp(target), unsaved: false, savedRun: validated });
    return proposal;
  }
  proposeCopy(destination: Target): OpenProposal {
    if (destination.tool === this.active.tool && destination.slot === this.active.slot) throw new TypeError("Copy destination must be a different document");
    return this.proposeOpen(contentOf(this.require(this.active)), destination, true);
  }
  proposeAlternate(id: string): OpenProposal | null {
    const pending = this.proposals.get(id);
    if (!pending) return null;
    const altSlot: Slot = pending.proposal.destination.slot === "draft" ? "reference" : "draft";
    const altTarget: Target = { tool: pending.proposal.destination.tool, slot: altSlot };
    return pending.savedRun
      ? this.proposeSavedRun(pending.savedRun, altTarget)
      : this.proposeOpen(pending.content, altTarget, pending.unsaved);
  }
  cancelOpen(id: string): void { this.proposals.delete(id); }
  private stamp(target: Target): string {
    const doc = this.find(target);
    return doc ? `${doc.id}:${doc.revision}:${doc.epoch}` : "empty";
  }
  open(id: string, confirmed = false): "opened" | "confirmation-required" | "stale" {
    const pending = this.proposals.get(id);
    if (!pending) return "stale";
    const { proposal, content, expected, unsaved, savedRun } = pending;
    if (expected !== this.stamp(proposal.destination)) { this.proposals.delete(id); return "stale"; }
    if (proposal.requiresConfirmation && !confirmed) return "confirmation-required";
    this.proposals.delete(id);
    const old = this.find(proposal.destination);
    if (old) for (const run of old.runs.values()) if (isActive(run)) this.supersede(run);
    const { tool, slot } = proposal.destination;
    const restoredSettings = savedRun && savedRun.provenance.requestedSettings.tool === tool
      ? Object.freeze({ ...savedRun.provenance.requestedSettings })
      : old?.settings ?? Object.freeze(defaults(tool, "auto"));
    const doc = newDocument(content, restoredSettings, unsaved);
    if (savedRun) {
      const ticket = Object.freeze({ tool, slot, sessionId: this.sessionId, operationId: crypto.randomUUID(), documentId: doc.id, revision: doc.revision });
      const source = sourceOf(doc);
      const identity = Object.freeze({
        runId: ticket.operationId,
        documentId: doc.id,
        revision: doc.revision,
        sourceDigest: savedRun.closure.inputDigest,
        toolchainRevision: savedRun.provenance.originalToolchainRevision,
      });
      const controller = new AbortController();
      const operation: Operation = Object.freeze({
        ticket,
        kind: "load-model",
        source,
        settings: restoredSettings,
        format: "json",
        compiler: Object.freeze(restoredSettings.scopeStrategy ? { scopeStrategy: restoredSettings.scopeStrategy } : {}),
        imports: savedRun.closure,
        signal: controller.signal,
      });
      const loaded: LoadedModel = freezeDeep(structuredClone({
        identity,
        closure: savedRun.closure,
        imports: { end: "exited", code: 0, signal: null, stdout: "", stderr: "" },
        declarations: savedRun.declarations,
        status: "loaded",
        message: null,
      }));
      const imported = savedRun.records.length
        ? Object.freeze([Object.freeze({ name: `${savedRun.source.title} (${savedRun.provenance.membership})`, records: savedRun.records, provenance: "unknown" as const })])
        : undefined;
      doc.runs.set(ticket.operationId, {
        ...(imported ? { imported } : {}),
        savedRun: freezeDeep(structuredClone(savedRun.provenance)),
        operation,
        controller,
        dispatched: true,
        status: "finished",
        output: [],
        identity,
        result: Object.freeze({ kind: "load-model" as const, value: loaded }),
        session: null,
        error: null,
      });
      doc.lanes.analysis = ticket.operationId;
      doc.epoch++;
    }
    this.state[tool][slot] = doc;
    this.state[tool].slot = slot;
    this.selected = tool;
    return "opened";
  }

  // [impl->req~workspace-handoff~1]
  route(): string { return `#/${this.active.tool}/${this.active.slot}`; }
  restoreRoute(hash: string): "restored" | "invalid" | "missing-reference" {
    const match = /^#\/(ide|configure|optimize)\/(draft|reference)$/.exec(hash);
    if (!match) return "invalid";
    const target: Target = { tool: match[1] as Tool, slot: match[2] as Slot };
    if (!this.find(target)) return "missing-reference";
    this.selected = target.tool;
    this.state[target.tool].slot = target.slot;
    return "restored";
  }

  // [impl->req~workspace-operations~1]
  begin(kind: OperationKind, format: CompilerFormat = "json", preference: { useCache?: boolean } = {}): Operation {
    if (kind !== "compile" && kind !== "compile-all" && kind !== "solve" && kind !== "session" && kind !== "load-model") throw new TypeError("Unsupported operation");
    const target = this.active, doc = this.require(target);
    if (preference.useCache !== undefined && (typeof preference.useCache !== "boolean" || kind !== "session" || target.tool !== "optimize")) throw new Error("Cache choice belongs to an optimization run");
    if (doc.lanes.reload && isActive(doc.runs.get(doc.lanes.reload)!) && ["compile", "compile-all", "session"].includes(kind)) throw new Error("Finish or cancel the pending reload before starting another Compile or Run");
    if (kind === "load-model" && target.tool !== "optimize") throw new Error("Model-only analysis belongs to Optimize");
    if (target.tool === "optimize" && (kind === "session" || kind === "load-model")) {
      const live = doc.lanes.session ? doc.runs.get(doc.lanes.session) : undefined;
      if (kind === "load-model" && live && isActive(live)) throw new Error("Quit the optimizer before loading another model");
      const loading = doc.lanes["load-model"] ? doc.runs.get(doc.lanes["load-model"]!) : undefined;
      if (loading && isActive(loading)) this.supersede(loading);
    }
    const lane = kind === "compile-all" ? "compile" : kind;
    const previous = doc.lanes[lane];
    if (previous) {
      const run = doc.runs.get(previous)!;
      if (isActive(run)) this.supersede(run);
    }
    const controller = new AbortController();
    const ticket = Object.freeze({ ...target, sessionId: this.sessionId, operationId: crypto.randomUUID(),
      documentId: doc.id, revision: doc.revision });
    const captured = [...doc.runs.values()].findLast(run => !run.savedRun && run.operation.source.revision === doc.revision &&
      ((run.result?.kind === "compile-all" && run.result.value.closure && run.result.value.outputs.some(output => output.format === "json" && output.artifact !== null)) ||
        (run.result?.kind === "load-model" && run.result.value.status === "loaded")));
    const imports = ["solve", "session", "load-model"].includes(kind) && (captured?.result?.kind === "compile-all" || captured?.result?.kind === "load-model") ? captured.result.value.closure : null;
    const activeSession = doc.lanes.session ? doc.runs.get(doc.lanes.session) : undefined;
    const reloadTarget = kind === "compile-all" && target.tool !== "optimize" && activeSession && isActive(activeSession) ? doc.lanes.session : undefined;
    const operation = Object.freeze({ ...(preference.useCache === undefined ? {} : { useCache: preference.useCache }), ...(reloadTarget ? { reloadTarget } : {}), ...(imports ? { imports } : {}), ticket, kind, source: sourceOf(doc), settings: doc.settings, format, compiler: Object.freeze(doc.settings.scopeStrategy ? { scopeStrategy: doc.settings.scopeStrategy } : {}), signal: controller.signal });
    doc.runs.set(ticket.operationId, { operation, controller, dispatched: false, status: "running", output: [], identity: null, result: null, error: null, session: kind === "session" ? { closure: null, snapshot: null, connection: "connecting", message: null, cursor: 0, generationId: null, records: [] } : null });
    doc.lanes[lane] = ticket.operationId;
    if (kind === "session" && target.tool === "optimize") doc.lanes.analysis = ticket.operationId;
    doc.epoch++;
    return operation;
  }
  // [impl->req~session-reload~1]
  beginReload(compilation: OperationTicket): Operation | null {
    const doc = this.find(compilation), compiled = doc?.runs.get(compilation.operationId);
    if (compilation.sessionId !== this.sessionId || !doc || doc.id !== compilation.documentId || !compiled ||
      doc.lanes.compile !== compilation.operationId || compiled.status !== "finished" || compiled.reloadAttempted || compiled.operation.signal.aborted ||
      compiled.result?.kind !== "compile-all" || compiled.operation.ticket.revision !== compilation.revision) return null;
    const from = compiled.operation.reloadTarget, previous = from ? doc.runs.get(from) : undefined;
    const batch = compiled.result.value, primary = batch.outputs.find(output => output.format === "json");
    if (!from || doc.lanes.session !== from || !previous || !isActive(previous) ||
      previous.session?.snapshot?.state === "closing" || previous.session?.snapshot?.state === "closed" ||
      !batch.closure || batch.status === "cancelled" || !primary?.artifact || primary.process.end !== "exited" || primary.process.code !== 0 ||
      (doc.lanes.reload && isActive(doc.runs.get(doc.lanes.reload)!))) return null;
    const controller = new AbortController();
    const ticket = Object.freeze({ ...compilation, operationId: crypto.randomUUID() });
    const operation: Operation = Object.freeze({ ticket, kind: "session", reloadFrom: from,
      source: compiled.operation.source, settings: compiled.operation.settings, compiler: compiled.operation.compiler,
      format: "json", imports: batch.closure, signal: controller.signal });
    doc.runs.set(ticket.operationId, { operation, controller, dispatched: false, status: "running", output: [], identity: null,
      result: null, error: null, session: { closure: null, snapshot: null, connection: "connecting", message: null, cursor: 0, generationId: null, records: [] } });
    compiled.reloadAttempted = true; doc.lanes.reload = ticket.operationId; doc.epoch++;
    return operation;
  }
  // [impl->req~session-reload~1]
  // [impl->req~configuration-reset~1]
  beginLoadedReload(captured: OperationTicket): Operation {
    const doc = this.find(captured), previous = doc?.runs.get(captured.operationId);
    if (captured.sessionId !== this.sessionId || !["ide", "configure"].includes(captured.tool) || !doc || doc.id !== captured.documentId ||
      doc.lanes.session !== captured.operationId || !previous || previous.operation.ticket.revision !== captured.revision ||
      !isActive(previous) || previous.session?.connection !== "connected" || previous.session.snapshot?.state !== "ready" ||
      !previous.session.closure || (doc.lanes.reload && isActive(doc.runs.get(doc.lanes.reload)!))) {
      throw new Error("Reload requires the captured, ready IDE or Configurator session");
    }
    const controller = new AbortController(), ticket = Object.freeze({ ...captured, operationId: crypto.randomUUID() });
    const operation: Operation = Object.freeze({ ...previous.operation, ticket, reloadFrom: captured.operationId,
      imports: previous.session.closure, signal: controller.signal });
    doc.runs.set(ticket.operationId, { operation, controller, dispatched: false, status: "running", output: [], identity: null,
      result: null, error: null, session: { closure: null, snapshot: null, connection: "connecting", message: null, cursor: 0, generationId: null, records: [] } });
    doc.lanes.reload = ticket.operationId; doc.epoch++; return operation;
  }
  claimOperation(operation: Operation): boolean {
    const pending = this.running(operation.ticket);
    if (!pending || pending.run.operation !== operation || pending.run.dispatched) return false;
    pending.run.dispatched = true;
    return true;
  }
  private supersede(run: RunState): void { run.status = "superseded"; run.controller.abort(); }
  private running(ticket: OperationTicket): { doc: DocumentState; run: RunState } | null {
    if (ticket.sessionId !== this.sessionId) return null;
    const doc = this.find(ticket), run = doc?.runs.get(ticket.operationId);
    if (!doc || doc.id !== ticket.documentId || !run || !isActive(run) ||
      ticket.revision !== run.operation.ticket.revision || (run.operation.kind !== "session" && doc.lanes[run.operation.kind === "compile-all" ? "compile" : run.operation.kind] !== ticket.operationId)) return null;
    return { doc, run };
  }
  private identityMatches(run: RunState, identity: RunIdentity): boolean {
    const source = run.operation.source;
    if (identity.documentId !== source.documentId || identity.revision !== source.revision ||
      identity.toolchainRevision !== TOOLCHAIN.revision || !identity.runId || !identity.sourceDigest) return false;
    return run.identity === null || (run.identity.runId === identity.runId && run.identity.sourceDigest === identity.sourceDigest);
  }
  appendOutput(ticket: OperationTicket, event: RawOutput & { readonly identity: RunIdentity }): boolean {
    const pending = this.running(ticket);
    if (!pending || !this.identityMatches(pending.run, event.identity) || !Number.isSafeInteger(event.sequence) ||
      event.sequence <= (pending.run.output.at(-1)?.sequence ?? -1) || !["stdout", "stderr"].includes(event.stream) || typeof event.text !== "string") return false;
    pending.run.identity ??= Object.freeze({ ...event.identity });
    pending.run.output.push(Object.freeze({ sequence: event.sequence, stream: event.stream, text: event.text }));
    return true;
  }
  // [impl->req~session-recovery~1]
  // [impl->req~session-dock~1]
  sessionConnection(ticket: OperationTicket, connection: SessionConnection, message: string | null): boolean {
    const pending = this.running(ticket);
    if (!pending?.run.session) return false;
    pending.run.session = Object.freeze({ ...pending.run.session, connection, message });
    if (connection === "lost") { pending.run.status = "failed"; pending.run.error = message; }
    return true;
  }
  sessionEvents(ticket: OperationTicket, poll: SessionPoll): boolean {
    const pending = this.running(ticket);
    if (!pending?.run.session) return false;
    const run = pending.run, old = run.session!, generation = poll.snapshot.generation;
    const source = run.operation.source;
    if (poll.snapshot.sessionId !== ticket.operationId || generation.documentId !== source.documentId || generation.revision !== source.revision ||
      generation.entry !== source.entry || (old.generationId !== null && old.generationId !== generation.id) ||
      JSON.stringify(generation.requested) !== JSON.stringify(run.operation.settings) ||
      (run.operation.reloadFrom ? poll.snapshot.reload?.fromSessionId !== run.operation.reloadFrom : poll.snapshot.reload !== undefined) ||
      (old.snapshot?.reload && old.snapshot.reload.status !== "preparing" && old.snapshot.reload.status !== poll.snapshot.reload?.status) ||
      (generation.identity && !this.identityMatches(run, generation.identity)) ||
      poll.cursor !== old.cursor + poll.events.length || poll.snapshot.cursor < poll.cursor || poll.more !== (poll.cursor < poll.snapshot.cursor)) return false;
    let sequence = run.output.at(-1)?.sequence ?? -1;
    let identity = run.identity ?? generation.identity;
    let closure = old.closure;
    const records = [...old.records], checks = [...(old.checks ?? [])], modelReports = [...(old.modelReports ?? [])], output: RawOutput[] = [];
    for (const [index, event] of poll.events.entries()) {
      if (event.cursor !== old.cursor + index + 1 || ("generationId" in event && event.generationId !== generation.id)) return false;
      if (event.kind === "generation" && (event.cursor !== 1 || event.generation.id !== generation.id || JSON.stringify(event.source) !== JSON.stringify(source))) return false;
      if ("identity" in event) {
        if (!this.identityMatches(run, event.identity) || (identity && JSON.stringify(identity) !== JSON.stringify(event.identity))) return false;
        identity ??= event.identity;
      }
      if (event.kind === "imports") {
        if (!identity || event.closure.inputDigest !== identity.sourceDigest ||
          (run.operation.imports && event.closure.digest !== run.operation.imports.digest) ||
          (closure && JSON.stringify(closure) !== JSON.stringify(event.closure))) return false;
        closure = event.closure;
      }
      if (event.kind === "output") {
        if (!Number.isSafeInteger(event.output.sequence) || event.output.sequence <= sequence || typeof event.output.text !== "string" || !["stdout", "stderr"].includes(event.output.stream)) return false;
        sequence = event.output.sequence; output.push(event.output);
      }
      if (event.kind === "reload" && (event.reload.fromSessionId !== run.operation.reloadFrom || event.reload.status !== poll.snapshot.reload?.status)) return false;
      // [impl->req~runtime-model~1]
      if (event.kind === "model-report") modelReports.push(event.report);
      // [impl->req~assertion-checks~1]
      if (event.kind === "assertions") {
        const start = records.length;
        for (const [index, record] of event.records.entries()) {
          const result = event.check.results.find(r => r.witnessOrdinal === start + index + 1);
          if (!result) return false;
          records.push({ record, boundsRevision: event.check.boundsRevision, bounds: event.check.bounds,
            assertion: { requestId: event.check.requestId, index: result.declaration.index } });
        }
        checks.push(event.check);
      }
      if (event.kind === "solutions") for (const record of event.records) records.push({ record, boundsRevision: event.boundsRevision, bounds: event.bounds });
    }
    if (!poll.more && records.length !== generation.records) return false;
    run.identity = identity ? Object.freeze({ ...identity }) : null;
    run.output.push(...freezeDeep(structuredClone(output)));
    run.session = freezeDeep(structuredClone({ ...old, snapshot: poll.snapshot, cursor: poll.cursor,
      generationId: generation.id, closure, records, checks, modelReports }));
    if (!poll.more && poll.snapshot.reload?.status === "committed" && pending.doc.lanes.reload === ticket.operationId && pending.doc.lanes.session === run.operation.reloadFrom) {
      pending.doc.lanes.session = ticket.operationId; delete pending.doc.lanes.reload; pending.doc.epoch++;
    }
    if (!poll.more && poll.snapshot.state === "closed") {
      run.status = "finished";
      if (pending.doc.lanes.reload === ticket.operationId) delete pending.doc.lanes.reload;
    }
    return true;
  }

  complete(ticket: OperationTicket, result: OperationResult): boolean {
    const pending = this.running(ticket);
    if (!pending || result.kind !== pending.run.operation.kind || !this.identityMatches(pending.run, result.value.identity)) return false;
    if (result.kind === "compile" && (result.value.format !== pending.run.operation.format ||
      result.value.requested.scopeStrategy !== pending.run.operation.compiler.scopeStrategy)) return false;
    if (result.kind === "compile-all" && (result.value.requested.scopeStrategy !== pending.run.operation.compiler.scopeStrategy ||
      (result.value.closure && result.value.closure.inputDigest !== result.value.identity.sourceDigest) ||
      result.value.outputs.some(output => !this.identityMatches(pending.run, output.identity) || output.identity.runId !== result.value.identity.runId ||
        output.identity.sourceDigest !== result.value.identity.sourceDigest || output.requested.scopeStrategy !== pending.run.operation.compiler.scopeStrategy))) return false;
    if (result.kind === "load-model") {
      if ((result.value.closure && result.value.closure.inputDigest !== result.value.identity.sourceDigest) ||
        (pending.run.operation.imports && (result.value.closure ? result.value.closure.digest !== pending.run.operation.imports.digest : result.value.status === "loaded"))) return false;
      if (result.value.status === "loaded") {
        if (pending.run.controller.signal.aborted || !result.value.closure || result.value.declarations?.error !== null || result.value.declarations.temporal !== false || !result.value.declarations.objectives) return false;
        try { new ResultDataset({ identity: result.value.identity, closureDigest: result.value.closure.digest }, result.value.declarations); } catch { return false; }
        pending.doc.lanes.analysis = ticket.operationId;
      }
    }
    if (result.kind === "solve") {
      if (pending.run.operation.imports && (result.value.closure
        ? result.value.closure.digest !== pending.run.operation.imports.digest
        : result.value.records.length > 0 || (result.value.process.end === "exited" && result.value.process.code === 0))) return false;
      const a = pending.run.operation.settings, b = result.value.requested;
      if (Object.keys(a).length !== Object.keys(b).length || Object.entries(a).some(([key, value]) => b[key as keyof SolverSettings] !== value)) return false;
    }
    pending.run.identity ??= Object.freeze({ ...result.value.identity });
    pending.run.result = freezeDeep(structuredClone(result));
    pending.run.status = "finished";
    pending.doc.epoch++;
    return true;
  }
  // [impl->req~model-data~1]
  appendData(ticket: OperationTicket, name: string, text: string): number {
    const doc = this.find(ticket), run = doc?.runs.get(ticket.operationId);
    if (ticket.sessionId !== this.sessionId || ticket.tool !== "optimize" || !doc || doc.id !== ticket.documentId ||
      doc.lanes.analysis !== ticket.operationId || !run || run.operation.ticket.revision !== ticket.revision ||
      isActive(run) || (run.session && run.session.snapshot?.state !== "closed")) throw new Error("The captured analysis is no longer available for importing data");
    if (!name || typeof name !== "string" || name.length > 1024) throw new Error("A saved-data filename is required");
    const view = this.document(ticket)!.runs.find(item => item.ticket.operationId === ticket.operationId)!;
    const dataset = analysisDataset(view); if (!dataset) throw new Error("Load a static model before adding instances");
    // [impl->req~saved-results~1]
    const records = savedData(text, dataset.schema), existing = analysisRecords(view), encoder = new TextEncoder();
    const bytes = [...existing, ...records].reduce((sum, record) => sum + encoder.encode(record.json).length, 0);
    if (bytes > DATA_BYTES) throw new Error("The combined analysis exceeds the 64 MiB data limit; previous results are retained");
    // Validation is atomic, independent of the visible matrix and its current filters.
    dataset.append(dataset.association, [...existing, ...records]);
    run.imported = Object.freeze([...(run.imported ?? []), Object.freeze({ name, records, provenance: "unknown" as const })]);
    doc.epoch++; return records.length;
  }
  fail(ticket: OperationTicket, message: string): boolean {
    const pending = this.running(ticket);
    if (!pending) return false;
    pending.run.error = message;
    pending.run.status = "failed";
    pending.run.controller.abort();
    pending.doc.epoch++;
    return true;
  }
  cancel(ticket: OperationTicket): boolean {
    const pending = this.running(ticket);
    if (!pending || pending.run.status === "stopping") return false;
    pending.run.status = "stopping";
    pending.doc.epoch++;
    pending.run.controller.abort();
    return true;
  }

  get shouldWarnBeforeLeaving(): boolean {
    return tools.some(tool => [this.state[tool].draft, this.state[tool].reference].some(doc => doc &&
      (!sameContent(doc.saved, contentOf(doc)) || [...doc.runs.values()].some(isActive))));
  }
}
