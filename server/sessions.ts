import { OptimizationCache } from "./optimization-cache.ts";
import { normalizeAllowedModelUrls } from "./url-policy.ts";
import type { CacheInput, CachedFront } from "./optimization-cache.ts";
import { searchInterruption } from "../src/sessions/interruption.ts";
import { ResultSchema } from "../src/results/schema.ts";
import { losslessJson } from "../src/results/json.ts";
import { ResultState, ResultDataset } from "../src/results/store.ts";
import { assertionCheck } from "./assertions.ts";
import { runtimeModelReport } from "./model-report.ts";
import { initialTraceLength, changeTraceLength, temporalSolutions, traceShape } from "./temporal.ts";
import { randomUUID, createHash } from "node:crypto";
import type { NativeSession, NativeSessionExit, NativeSessionReply } from "./native-session.ts";
import type { ClaferToolchain } from "./toolchain.ts";
import type { RawOutput, RunIdentity, SolverSettings, SourceClosure, SourceDocument } from "../src/toolchain/contract.ts";
import type { SessionTransferSeed } from "./session-transfer.ts";
import { inspectSessionBounds, prepareTransferredSession, restoreTransferredSession, transferSettings, transferOptions } from "./session-transfer.ts";
import { TOOLCHAIN } from "../src/toolchain/contract.ts";
import { replArguments } from "../src/toolchain/commands.ts";
import type { AssertionCheck, SessionAction, SessionEvent, SessionEventPayload, SessionGeneration, SessionPoll, SessionRequestState, SessionReload, SessionSnapshot } from "../src/sessions/contract.ts";
import { scopeCommand, sessionAction, sessionBackend } from "../src/sessions/protocol.ts";

export interface SessionToolchain { openSession: ClaferToolchain["openSession"]; loadModel?: ClaferToolchain["loadModel"] }
export class SessionError extends Error {
  readonly status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}
export interface SessionStart {
  readonly useCache?: boolean;
  readonly sessionId: string;
  readonly requestId: string;
  readonly source: SourceDocument;
  readonly settings: SolverSettings;
  readonly imports?: SourceClosure;
  readonly reloadFrom?: string;
}
export type SessionStartReference = Omit<SessionStart, "imports"> & { readonly imports?: Pick<SourceClosure, "inputDigest" | "digest"> };
interface Request { fingerprint: string; state: SessionRequestState }
function canonical(value: unknown): string {
  if (!value || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  return `{${Object.keys(value).filter(key => (value as Record<string, unknown>)[key] !== undefined).sort().map(key => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`).join(",")}}`;
}
function fingerprint(value: unknown): string { return createHash("sha256").update(canonical(value)).digest("hex"); }
function message(error: unknown): string { return error instanceof Error ? error.message : String(error); }

// [impl->req~session-reload~1]
// [impl->req~session-controls~1]
// [impl->req~session-recovery~1]
class ManagedSession {
  readonly id: string;
  readonly owner: string;
  readonly source: SourceDocument;
  readonly requests = new Map<string, Request>();
  touched = Date.now();
  private readonly client: SessionToolchain;
  private readonly cache: OptimizationCache;
  private readonly allowedModelUrls: readonly string[] | undefined;
  private cacheInput: CacheInput | null = null;
  private readonly startInput: SessionStart;
  private readonly abort = new AbortController();
  private readonly history: SessionEvent[] = [];
  private readonly historyLimit: number;
  private historyBytes = 0;
  private generation: SessionGeneration;
  private state: SessionSnapshot["state"] = "starting";
  private request: SessionRequestState;
  private notice: string | null = null;
  private exit: NativeSessionExit | null = null;
  private native: NativeSession | null = null;
  private task: Promise<void> | null = null;
  private stopRequested = false;
  private quitRequested = false;
  private closingNative = false;
  private forcedReason: string | null = null;
  private closedEvent = false;
  private parent: ManagedSession | null;
  private replacement: ManagedSession | null = null;
  private reload: SessionReload | undefined;
  private startup: NativeSessionReply | null = null;
  private runtimeMaxInt: number | null = null;
  private traceLength: number | null | undefined;
  private optimizationSchema: ResultSchema | null = null;
  private feasibility: AssertionCheck["feasibility"] = "unknown";

  constructor(owner: string, input: SessionStart, client: SessionToolchain, historyLimit: number, parent: ManagedSession | null, cache: OptimizationCache, allowedModelUrls?: readonly string[]) {
    this.cache = cache;
    this.allowedModelUrls = allowedModelUrls;
    this.owner = owner; this.id = input.sessionId; this.client = client; this.historyLimit = historyLimit;
    this.startInput = structuredClone(input); this.source = this.startInput.source; this.parent = parent;
    if (parent) this.reload = { fromSessionId: parent.id, status: "preparing", message: null };
    this.generation = { id: randomUUID(), documentId: this.source.documentId, revision: this.source.revision, entry: this.source.entry,
      currentTrace: null, requested: this.startInput.settings, ...(input.useCache ? { cache: { status: "checking" as const } } : {}), identity: null, backend: null, declarations: null, bounds: null, boundsRevision: 0, records: 0, epochRecords: 0, outcome: null };
    this.request = { requestId: input.requestId, action: { kind: "start" }, status: "running", message: null, ...(input.settings.tool === "optimize" ? {} : { batch: { requested: parent && input.settings.tool === "configure" ? 0 : input.settings.limit, completed: 0 } }) };
    this.requests.set(input.requestId, { fingerprint: fingerprint(input), state: this.request });
    if (parent) parent.reserve(this);
    this.emit({ kind: "generation", generation: this.generation, source: this.source });
    if (!this.active) return;
    this.run(async () => {
      const seed = this.parent ? await this.parent.transferSeed(this) : null;
      if (this.abort.signal.aborted) throw new Error(this.notice ?? "Session start was cancelled");
      const launch = seed ? transferSettings(seed, this.startInput.settings, this.startInput.settings.limit) : this.startInput.settings;
      this.generation = { ...this.generation, launch };
      let imports = this.startInput.imports;
      // [impl->req~optimization-cache~1]
      if (this.startInput.useCache) {
        const loaded = await this.client.loadModel!(this.source, {
          ...(imports ? { imports } : {}),
          ...(this.allowedModelUrls !== undefined ? { allowedModelUrls: this.allowedModelUrls } : {}),
          signal: this.abort.signal,
        });
        if (this.abort.signal.aborted || this.quitRequested) {
          this.generation = { ...this.generation, cache: { status: "unavailable", message: "Cache lookup cancelled" } };
          this.forcedReason ??= this.quitRequested ? "quit" : "cancelled";
          return;
        }
        if (loaded.status !== "loaded" || !loaded.closure || !loaded.declarations) {
          this.identity(loaded.identity);
          this.notice = loaded.message ?? `Cache model preparation ${loaded.status}`;
          this.generation = { ...this.generation, cache: { status: "unavailable", message: this.notice },
            ...(!loaded.closure ? { interruption: searchInterruption(loaded.imports, null, "imports") } : {}) };
          this.output({ identity: loaded.identity, sequence: 0, stream: "stderr", text: this.notice + "\n" });
          this.forcedReason ??= !loaded.closure && loaded.imports.end !== "exited" ? loaded.imports.end : "tool-error"; return;
        }
        this.cacheInput = { source: this.source, settings: launch, closure: loaded.closure, declarations: loaded.declarations };
        const cached = this.cache.get(this.owner, this.cacheInput);
        if (cached) { this.replayCache(cached, loaded.identity, loaded.closure); return; }
        this.generation = { ...this.generation, cache: { status: "miss", message: "No matching cached front; running a fresh optimization" } };
        imports = loaded.closure;
      }
      if (this.abort.signal.aborted || this.quitRequested) { this.forcedReason ??= this.quitRequested ? "quit" : "cancelled"; return; }
      const opened = await this.client.openSession(this.source, launch, {
        ...(seed ? transferOptions(seed) : {}),
        ...(imports ? { imports } : {}),
        ...(this.allowedModelUrls !== undefined ? { allowedModelUrls: this.allowedModelUrls } : {}),
        signal: this.abort.signal,
        onOutput: output => this.output(output), maxOutputBytes: Math.floor(historyLimit / 4),
      });
      this.identity(opened.identity);
      if (!opened.session) {
        this.generation = { ...this.generation, interruption: searchInterruption(opened.imports, null, "imports") };
        this.notice = opened.imports.error ?? (opened.imports.stderr || opened.imports.stdout || `Import capture ${opened.imports.end}`);
        this.forcedReason ??= opened.imports.end === "exited" ? "tool-error" : opened.imports.end;
        return;
      }
      this.native = opened.session;
      this.emit({ kind: "imports", generationId: this.generation.id, closure: this.native.closure });
      void this.native.closed.then(exit => { if (!this.task) this.close(exit); });
      const first = this.startup = await this.native.started;
      this.generation = { ...this.generation, backend: sessionBackend(first), declarations: this.native.declarations, z3Domain: this.native.z3Domain };
      this.traceLength = this.generation.backend ? initialTraceLength(this.native, this.generation.backend, first) : undefined;
      this.generation = { ...this.generation, temporal: this.traceLength !== undefined };
      if (seed) {
        // [impl->req~configuration-reset~1]
        const prepared = this.startInput.settings.tool === "configure"
          ? { ...await restoreTransferredSession(seed, this.native), first: null } : await prepareTransferredSession(seed, this.native);
        if (this.abort.signal.aborted || !this.parent!.canCommit(this)) throw new Error("The reload target is no longer available");
        this.generation = { ...this.generation, bounds: prepared.bounds };
        const outcome = prepared.first ? this.solutions(prepared.first) : null;
        if (this.forcedReason) throw new Error(this.notice ?? "Reload output could not be retained");
        const reload: SessionReload = { fromSessionId: this.parent!.id, status: "committed", message: null,
          report: { scopes: prepared.mapping, adjustments: prepared.adjustments, integerChange: prepared.integerChange } };
        if (!this.emit({ kind: "reload", generationId: this.generation.id, reload })) throw new Error("The reload report could not be retained");
        this.reload = reload; this.runtimeMaxInt = seed.runtimeMaxInt;
        this.parent!.commitReplacement(this); this.parent = null; this.state = "busy";
        if (outcome === "instances") await this.enumerate(this.startInput.settings.limit - 1);
        return;
      }
      if (first.end === "ready" && (!this.stopRequested || this.replacement || this.startInput.settings.tool === "optimize") && !this.quitRequested) {
        try { await this.readBounds(null); } catch (error) { this.notice = message(error); }
      }
      const outcome = this.solutions(first);
      if (this.startInput.settings.tool === "optimize") await this.optimizeFront(outcome);
      else if (outcome === "instances") await this.enumerate(this.startInput.settings.limit - 1);
    });
  }

  // [impl->req~optimization-cache~1]
  private replayCache(front: CachedFront, identity: RunIdentity, closure: SourceClosure): void {
    this.identity(identity);
    this.generation = { ...this.generation, backend: front.backend, bounds: front.bounds, declarations: front.declarations, temporal: false,
      cache: { status: "hit", origin: { identity: front.identity, completedAt: front.completedAt } } };
    if (!this.emit({ kind: "imports", generationId: this.generation.id, closure })) {
      this.generation = { ...this.generation, outcome: "output-limit", interruption: { kind: "output-limit", stage: "search" } };
      return;
    }
    let sequence = 0;
    this.output({ identity, sequence: sequence++, stream: "stdout", text: `Cache hit: replaying the completed ${front.backend} optimization from ${new Date(front.completedAt).toISOString()}. No solver was started.\nOriginal solver output follows.\n` });
    for (const output of front.output) {
      if (this.forcedReason) break;
      this.output({ identity, ...output, sequence: sequence++ });
    }
    for (const record of front.records) {
      if (this.forcedReason || !this.emit({ kind: "solutions", generationId: this.generation.id, identity, boundsRevision: 0,
        bounds: front.bounds, records: [record], outcome: "instances" })) break;
      this.generation = { ...this.generation, records: this.generation.records + 1, epochRecords: this.generation.epochRecords + 1 };
    }
    if (this.forcedReason) {
      this.generation = { ...this.generation, outcome: "output-limit", interruption: { kind: "output-limit", stage: "search" } };
      return;
    }
    this.generation = { ...this.generation, outcome: front.outcome };
    this.forcedReason = "cache-hit";
    this.notice = "Cached complete result; original solver provenance retained";
  }
  private saveCache(exit: NativeSessionExit | null): void {
    const input = this.cacheInput, front = this.generation;
    if (!input || !this.native || this.forcedReason || exit?.end !== "exited" || exit.code !== 0 || exit.cleanupError || front.interruption ||
      !front.identity || !front.backend || !front.bounds || !front.declarations || !["exhausted", "infeasible-within-bounds"].includes(front.outcome ?? "")) return;
    try {
      if (canonical(input.closure) !== canonical(this.native.closure)) throw new Error("The run's captured imports changed during cache preparation");
      const records = this.history.flatMap(event => event.kind === "solutions" ? event.records : []);
      if (records.length !== front.records) throw new Error("The cached front does not match the retained records");
      const stored = this.cache.put(this.owner, input, { identity: front.identity, completedAt: Date.now(), backend: front.backend, bounds: front.bounds,
        declarations: front.declarations, outcome: front.outcome as CachedFront["outcome"], records,
        output: this.history.flatMap(event => event.kind === "output" ? [event.output] : []) });
      this.generation = { ...this.generation, cache: { status: "miss", stored: stored === "stored", message: stored === "stored" ? "Fresh complete result stored in this browser session's cache" : "Fresh complete result retained; too large for the cache" } };
    } catch (error) { this.generation = { ...this.generation, cache: { status: "miss", stored: false, message: `Fresh result retained; cache storage failed: ${message(error)}` } }; }
  }

  get active(): boolean { return this.state !== "closed"; }
  snapshot(): SessionSnapshot {
    return structuredClone({ sessionId: this.id, state: this.state, generation: this.generation, request: this.request,
      message: this.notice, exit: this.exit, cursor: this.history.length,
      ...(this.reload ? { reload: this.reload } : {}), ...(this.replacement ? { replacementId: this.replacement.id } : {}) });
  }
  matchesReference(input: SessionStartReference): boolean {
    const reference = (value: SessionStartReference) => ({ ...value,
      ...(value.imports ? { imports: { inputDigest: value.imports.inputDigest, digest: value.imports.digest } } : {}) });
    return canonical(reference(this.startInput)) === canonical(reference(input));
  }
  capturedImports(source: SourceDocument, ref: Pick<SourceClosure, "inputDigest" | "digest">): SourceClosure | null {
    const closure = this.native?.closure;
    return this.active && closure && canonical(source) === canonical(this.source) &&
      ref.inputDigest === closure.inputDigest && ref.digest === closure.digest ? structuredClone(closure) : null;
  }
  private reserve(candidate: ManagedSession): void {
    if (!this.active || this.quitRequested || this.forcedReason || this.reload?.status === "preparing") throw new SessionError(409, "The reload target is closing or not yet loaded");
    if (this.replacement) throw new SessionError(409, "A replacement is already being prepared for this session");
    if (candidate.source.documentId !== this.source.documentId || candidate.source.revision < this.source.revision || candidate.startInput.settings.tool !== this.startInput.settings.tool) throw new SessionError(409, "Reload belongs to another document, tool or older revision");
    this.replacement = candidate; this.stopRequested = true; this.notice = null; this.touched = Date.now();
    if (!this.task) this.state = "reloading";
  }
  private async transferSeed(candidate: ManagedSession): Promise<SessionTransferSeed> {
    await this.task;
    if (!this.canCommit(candidate)) throw new Error("The previous session is unavailable for reload");
    let seed: SessionTransferSeed | null = null;
    // This inspection occupies the old session's command slot, so Quit waits for
    // it and Kill can interrupt it without overlapping native commands.
    this.run(async () => {
      if (!this.generation.bounds) await this.readBounds(null);
      if (!this.native || !this.startup || !this.generation.bounds) throw new Error("The previous session has no acknowledged settings");
      seed = { session: this.native, startup: this.startup, bounds: this.generation.bounds, runtimeMaxInt: this.runtimeMaxInt };
    }, false);
    await this.task;
    if (!seed || !this.canCommit(candidate)) throw new Error(this.notice ?? "The previous session is unavailable for reload");
    return seed;
  }
  private canCommit(candidate: ManagedSession): boolean {
    return this.replacement === candidate && this.active && !this.quitRequested && !this.forcedReason && !!this.native?.ready;
  }
  private commitReplacement(candidate: ManagedSession): void {
    this.replacement = null; this.quitRequested = true; this.state = "closing";
    this.notice = `Replaced by compiled revision ${candidate.source.revision}`;
    this.run(async () => {}, false);
  }
  private releaseReplacement(candidate: ManagedSession, notice: string): void {
    if (this.replacement !== candidate) return;
    this.replacement = null;
    if (this.active && !this.quitRequested && !this.forcedReason) {
      this.notice = `Reload did not replace this session: ${notice}`;
      if (!this.task) this.state = "ready";
    }
  }
  private rollback(): void {
    if (this.reload?.status !== "preparing") return;
    this.reload = { ...this.reload, status: "failed", message: this.notice ?? "Replacement did not load" };
    this.parent?.releaseReplacement(this, this.reload.message!); this.parent = null;
    this.emit({ kind: "reload", generationId: this.generation.id, reload: this.reload }, true);
  }
  private identity(identity: RunIdentity): void {
    if (identity.documentId !== this.source.documentId || identity.revision !== this.source.revision || identity.toolchainRevision !== TOOLCHAIN.revision ||
      (this.generation.identity && canonical(identity) !== canonical(this.generation.identity))) throw new Error("Native output belongs to another source/session");
    this.generation = { ...this.generation, identity };
  }
  private output(event: RawOutput & { readonly identity: RunIdentity }): void {
    this.identity(event.identity);
    this.emit({ kind: "output", generationId: this.generation.id, identity: event.identity,
      output: { sequence: event.sequence, stream: event.stream, text: event.text } });
  }
  private emit(payload: SessionEventPayload, terminal = false): boolean {
    const event = { ...structuredClone(payload), cursor: this.history.length + 1 } as SessionEvent;
    const size = Buffer.byteLength(JSON.stringify(event));
    if (!terminal && this.historyBytes + size > this.historyLimit) {
      this.force("output-limit", "Session output history reached its limit; completed events are retained");
      return false;
    }
    this.history.push(event); this.historyBytes += size;
    return true;
  }
  poll(after: number): SessionPoll {
    if (!Number.isSafeInteger(after) || after < 0 || after > this.history.length) throw new SessionError(400, "Invalid session event cursor");
    this.touched = Date.now();
    if (this.reload?.status === "preparing" && this.parent) this.parent.touched = this.touched;
    let bytes = 0;
    const events: SessionEvent[] = [];
    for (let i = after; i < this.history.length && events.length < 256; i++) {
      const event = this.history[i]!, size = Buffer.byteLength(JSON.stringify(event));
      if (events.length && bytes + size > 1024 * 1024) break;
      events.push(event); bytes += size;
    }
    const cursor = after + events.length;
    return structuredClone({ snapshot: this.snapshot(), events, cursor, more: cursor < this.history.length });
  }
  private updateRequest(request: SessionRequestState): void {
    const stored = this.requests.get(request.requestId)!;
    stored.state = request;
    if (request.requestId === this.request.requestId) this.request = request;
    this.emit({ kind: "request", request }, this.forcedReason !== null);
  }
  private run(work: () => Promise<void>, recordRequest = true): void {
    this.task = Promise.resolve().then(work).catch(error => {
      this.notice = message(error);
      if (this.generation.cache?.status === "checking") this.generation = { ...this.generation, cache: { status: "unavailable", message: this.notice } };
      if (recordRequest) this.updateRequest({ ...this.request, status: "failed", message: this.notice });
      if (this.reload?.status === "preparing") this.force("reload-failed", this.notice);
    }).then(async () => {
      if (this.quitRequested && this.native?.ready && !this.forcedReason) { this.closingNative = true; await this.native.command("q"); }
      if (recordRequest && this.request.status === "running") this.updateRequest({ ...this.request,
        status: this.stopRequested && !this.quitRequested ? "stopped" : "finished", message: this.notice });
      if (this.native?.alive && this.native.ready && !this.forcedReason) this.state = this.replacement ? "reloading" : "ready";
      else this.close(this.native ? await this.native.closed : null);
    }).catch(async error => {
      this.notice = message(error); this.force("tool-error", this.notice);
      this.close(this.native ? await this.native.terminate("cancelled") : null);
    }).finally(() => { this.task = null; });
  }
  private close(exit: NativeSessionExit | null): void {
    if (this.closedEvent) return;
    this.state = "closed"; this.closedEvent = true; this.exit = exit;
    this.saveCache(exit);
    // [impl->req~search-limits~1]
    if (!this.generation.interruption && exit && ["timed-out", "output-limit", "killed", "cancelled"].includes(exit.end)) {
      this.generation = { ...this.generation, interruption: searchInterruption({ end: exit.end, stdout: "", stderr: "" }, null,
        this.closingNative ? "shutdown" : this.request.action.kind === "start" ? "startup" : "search") };
    }
    this.replacement?.force("cancelled", "The previous session closed during reload");
    this.rollback();
    if (this.request.status === "running") this.updateRequest({ ...this.request, status: "failed", message: this.notice ?? "The solver closed" });
    const reason = this.forcedReason ?? (exit?.end === "exited" && exit.code === 0 && this.quitRequested ? "quit" : exit?.end ?? "tool-error");
    if (exit?.cleanupError) this.notice = `Source cleanup failed: ${exit.cleanupError}`;
    else if (exit && (exit.code !== 0 || exit.end !== "exited") && !this.notice) this.notice = exit.error ?? `Solver ${exit.end}${exit.code === null ? "" : ` (exit ${exit.code})`}`;
    this.emit({ kind: "closed", reason, message: this.notice, exit }, true);
  }
  private force(reason: string, notice: string | null): void {
    if (!this.active || this.forcedReason) return;
    this.forcedReason = reason; this.notice = notice; this.state = "closing"; this.stopRequested = true;
    this.replacement?.force("cancelled", "The previous session was stopped during reload");
    this.rollback();
    if (this.native?.alive) void this.native.terminate(reason === "output-limit" ? "output-limit" : reason === "killed" ? "killed" : "cancelled");
    this.abort.abort();
    if (!this.task && !this.native) this.close(null);
  }
  async shutdown(reason = "shutdown"): Promise<void> {
    this.force(reason, reason === "expired" ? "The disconnected session lease expired" : "The service is closing");
    await this.task;
    if (this.native) await this.native.terminate("cancelled");
  }
  private async reply(command: string): Promise<NativeSessionReply> {
    if (!this.native?.ready) throw new Error("The solver session is not ready");
    return this.native.command(command);
  }
  private async readBounds(requested: SessionAction | null): Promise<void> {
    this.generation = { ...this.generation, bounds: null };
    try {
      const backend = this.generation.backend;
      if (!backend) throw new Error("The native backend was not reported");
      const bounds = await inspectSessionBounds(this.native!, backend, this.traceLength);
      this.generation = { ...this.generation, bounds };
      this.emit({ kind: "bounds", generationId: this.generation.id, boundsRevision: this.generation.boundsRevision, requested, effective: bounds, message: null });
    } catch (error) {
      this.emit({ kind: "bounds", generationId: this.generation.id, boundsRevision: this.generation.boundsRevision, requested, effective: null, message: message(error) });
      throw error;
    }
  }
  // [impl->req~temporal-controls~1]
  private solutions(reply: NativeSessionReply, action: SessionAction["kind"] = "next") {
    const parsed = temporalSolutions(reply, this.generation.epochRecords, action);
    const records = parsed.records; let outcome = parsed.outcome, target = this.generation.currentTrace;
    this.generation = { ...this.generation, interruption: searchInterruption(reply, outcome, reply === this.startup ? "startup" : "search") };
    for (const [index, record] of records.entries()) {
      try {
        const shape = traceShape(record);
        target = shape ? { ...shape, ordinal: this.generation.records + index + 1, boundsRevision: this.generation.boundsRevision } : null;
        if (shape && this.traceLength === undefined) {
          this.traceLength = null;
          this.generation = { ...this.generation, temporal: true };
          if (this.generation.bounds) this.generation = { ...this.generation, bounds: { ...this.generation.bounds, traceLength: null } };
        }
      } catch { target = null; outcome = "protocol-error"; }
    }
    // [impl->req~optimization-session~1]
    if (this.startInput.settings.tool === "optimize" && records.length) {
      try {
        this.optimizationSchema ??= new ResultSchema(this.native!.declarations.declarations);
        for (const record of records) {
          if (record.kind !== "instance") throw new Error("Optimization returned a temporal trace");
          new ResultState(losslessJson(record.json), this.optimizationSchema);
        }
      } catch (error) { outcome = "protocol-error"; this.notice = `Invalid optimization record: ${message(error)}`; }
    }
    if (records.length && outcome !== "protocol-error" && this.feasibility !== "feasible") {
      try {
        const association = { identity: reply.identity, closureDigest: this.native!.closure.digest };
        new ResultDataset(association, this.native!.declarations).append(association, records);
        this.feasibility = "feasible";
      } catch { /* Raw records remain inspectable, but cannot establish assertion feasibility. */ }
    } else if (!records.length && outcome === "infeasible-within-bounds" && (this.generation.backend !== "alloy" || this.generation.declarations?.alloyEscapes === false)) this.feasibility = "infeasible";
    if (!this.emit({ kind: "solutions", generationId: this.generation.id, identity: reply.identity,
      boundsRevision: this.generation.boundsRevision, bounds: this.generation.bounds, records, outcome })) {
      this.generation = { ...this.generation, outcome: "output-limit" }; return "output-limit";
    }
    this.generation = { ...this.generation, currentTrace: target ?? null, outcome, records: this.generation.records + records.length,
      epochRecords: this.generation.epochRecords + records.length };
    // [impl->req~configuration-batches~1]
    if (this.request.batch && records.length) this.updateRequest({ ...this.request, batch: { ...this.request.batch, completed: this.request.batch.completed + records.length } });
    return outcome;
  }
  // [impl->req~assertion-checks~1]
  private async checkAssertions(requestId: string, line: number | null): Promise<void> {
    const reply = await this.reply(line === null ? "check" : `check ${line}`);
    this.identity(reply.identity);
    const association = { identity: reply.identity, closureDigest: this.native!.closure.digest };
    let witnesses: ResultDataset | null = null;
    const { check, records } = assertionCheck(reply, { requestId, line, backend: this.generation.backend!, temporal: this.generation.temporal === true,
      catalogue: this.generation.declarations?.assertions, bounds: this.generation.bounds,
      boundsRevision: this.generation.boundsRevision, priorRecords: this.generation.records, feasibility: this.feasibility,
      validateWitness: record => {
        witnesses ??= new ResultDataset(association, this.native!.declarations);
        witnesses.append(association, [record]);
      } });
    if (!this.emit({ kind: "assertions", generationId: this.generation.id, identity: reply.identity, check, records })) return;
    // Check witnesses affect native display history, not enumeration or Fork's target.
    this.generation = { ...this.generation, records: this.generation.records + records.length };
    this.feasibility = check.feasibility; this.notice = check.message;
  }
  // [impl->req~runtime-model~1]
  private async inspectModel(requestId: string): Promise<void> {
    const reply = await this.reply("claferModel");
    this.identity(reply.identity);
    const report = runtimeModelReport(reply, requestId, this.generation.bounds, this.generation.boundsRevision);
    if (this.emit({ kind: "model-report", generationId: this.generation.id, identity: reply.identity, report })) this.notice = report.message;
  }
  // [impl->req~optimization-session~1]
  private async optimizeFront(outcome: SessionGeneration["outcome"] = "instances"): Promise<void> {
    if (!this.generation.bounds && this.native?.ready && !this.quitRequested) {
      try { await this.readBounds(null); } catch (error) { this.notice = message(error); }
    }
    if (outcome === "instances") await this.enumerate(Infinity);
    // Only a deliberate Stop can resume. An unrecognized/failed point leaves a gap.
    if (this.generation.outcome !== "instances") this.quitRequested = true;
  }
  private async enumerate(count: number): Promise<void> {
    for (let i = 0; i < count && !this.stopRequested && !this.quitRequested && this.native?.ready; i++) {
      if (this.solutions(await this.reply("n")) !== "instances") break;
    }
  }
  action(requestId: string, raw: unknown): SessionSnapshot {
    const action = sessionAction(raw), signature = fingerprint(action), previous = this.requests.get(requestId);
    if (previous) {
      if (previous.fingerprint !== signature) throw new SessionError(409, "This request ID already names different work");
      this.touched = Date.now(); return this.snapshot();
    }
    if (!this.active) throw new SessionError(409, "The solver session is closed");
    if (this.requests.size >= 4096) throw new SessionError(429, "Session command history is full; retain results and start another session");
    if (action.kind === "stop" && !this.replacement && (!this.task || !["start", "next", "optimize", "fork", "next-configuration"].includes(this.request.action.kind))) throw new SessionError(409, "No batch is running");
    if (!["stop", "quit", "kill"].includes(action.kind) && (this.task || this.replacement || !this.native?.ready)) throw new SessionError(409, "The solver is busy");
    // Optimization has one fixed captured bounds context; changing it requires a new Run.
    if (this.startInput.settings.tool === "optimize" && !["optimize", "bounds", "stop", "quit", "kill"].includes(action.kind)) throw new SessionError(409, "Start a new optimization to change its bounds; Continue resumes the captured front");
    if (action.kind === "optimize" && this.startInput.settings.tool !== "optimize") throw new SessionError(409, "Continue optimization requires an optimization session");
    let command: string | undefined;
    if (action.kind === "clafer-model") {
      if (!["ide", "configure"].includes(this.startInput.settings.tool) || this.generation.backend !== "alloy") {
        throw new SessionError(409, "Clafer Model requires a loaded Alloy IDE or Configure session");
      }
    } else if (action.kind === "check") {
      if (this.startInput.settings.tool !== "ide" || !this.generation.backend) throw new SessionError(409, "Check requires a loaded IDE session");
    } else if (["fork", "next-configuration", "trace-length"].includes(action.kind)) {
      if (this.startInput.settings.tool !== "ide" || this.traceLength === undefined || !["alloy", "z3"].includes(this.generation.backend ?? "")) throw new SessionError(409, "This action requires a loaded temporal IDE session");
      if (action.kind === "trace-length") {
        if (this.generation.backend === "z3" && action.value > 1000) throw new SessionError(400, "Z3 supports a maximum trace length of 1000");
      } else if (action.kind === "fork" || action.kind === "next-configuration") {
        const current = this.generation.currentTrace;
        if (!current || action.ordinal !== current.ordinal || action.boundsRevision !== current.boundsRevision || current.boundsRevision !== this.generation.boundsRevision) throw new SessionError(409, "Select the active trace in the current bounds before this action");
        const maxForkState = this.generation.backend === "alloy"
          ? Math.min(current.states, Math.max(1, this.traceLength ?? current.states) - 1)
          : current.states - 1;
        if (action.kind === "fork" && action.state > maxForkState) throw new SessionError(400, "Choose a zero-based state in the active trace");
        command = action.kind === "fork" ? `fork ${action.state}` : "config";
      }
    } else if (!["optimize", "next", "bounds", "stop", "quit", "kill"].includes(action.kind)) {
      if (!this.generation.backend || !this.generation.bounds) throw new SessionError(409, "Refresh effective bounds before changing settings");
      command = scopeCommand(action, this.generation.backend, this.generation.bounds);
    }
    const request: SessionRequestState = { requestId, action, status: "running", message: null, ...(action.kind === "next" ? { batch: { requested: action.count, completed: 0 } } : {}) };
    this.requests.set(requestId, { fingerprint: signature, state: request }); this.touched = Date.now();
    if (["stop", "quit", "kill"].includes(action.kind)) {
      if (this.reload?.status === "preparing") {
        this.force(action.kind === "kill" ? "killed" : "cancelled", `Reload cancelled by ${action.kind}; the previous session is retained`);
        this.updateRequest({ ...request, status: "finished" }); return this.snapshot();
      }
      this.replacement?.force("cancelled", `Reload cancelled by ${action.kind}`);
      if (action.kind === "kill") this.force("killed", "Solver killed; completed results retained");
      else {
        this.stopRequested = true;
        if (action.kind === "quit") {
          this.quitRequested = true;
          if (!this.native) this.abort.abort();
        }
        this.state = action.kind === "quit" ? "closing" : "stopping";
        if (!this.task) this.run(async () => {});
      }
      this.updateRequest({ ...request, status: "finished" });
      return this.snapshot();
    }
    this.stopRequested = false; this.quitRequested = false; this.notice = null;
    this.request = request; this.state = "busy"; this.emit({ kind: "request", request });
    this.run(async () => {
      if (action.kind === "clafer-model") await this.inspectModel(requestId);
      else if (action.kind === "check") await this.checkAssertions(requestId, action.line);
      else if (action.kind === "optimize") await this.optimizeFront();
      else if (action.kind === "next") await this.enumerate(action.count);
      else if (action.kind === "bounds") await this.readBounds(null);
      else if (action.kind === "fork" || action.kind === "next-configuration") this.solutions(await this.reply(command!), action.kind);
      else if (action.kind === "trace-length") {
        this.feasibility = "unknown";
        this.generation = { ...this.generation, currentTrace: null, boundsRevision: this.generation.boundsRevision + 1, epochRecords: 0, outcome: null, bounds: null };
        this.traceLength = null;
        await changeTraceLength(this.native!, this.generation.backend!, action.value);
        this.traceLength = action.value;
        await this.readBounds(action);
      } else {
        this.feasibility = "unknown";
        this.generation = { ...this.generation, currentTrace: null, boundsRevision: this.generation.boundsRevision + 1, epochRecords: 0, outcome: null, bounds: null };
        const result = await this.reply(command!);
        if (result.end !== "ready") throw new Error(`Scope change ${result.end}; see Output`);
        await this.readBounds(action);
        if (action.kind === "max-int" && this.generation.backend === "choco" && this.generation.bounds?.integers?.max === action.value) this.runtimeMaxInt = action.value;
      }
    });
    return this.snapshot();
  }
}

export interface SessionsOptions {
  readonly client: SessionToolchain;
  readonly allowedModelUrls?: readonly string[];
  readonly leaseMs?: number;
  readonly maxActive?: number;
  readonly maxRetained?: number;
  readonly historyBytes?: number;
  readonly maxCreated?: number;
}

// [impl->req~session-recovery~1]
// [impl->req~deployment-rollout~1]
export class SolverSessions {
  readonly serviceId = randomUUID();
  private readonly used = new Set<string>();
  private readonly sessions = new Map<string, ManagedSession>();
  private readonly cache = new OptimizationCache();
  private readonly allowedModelUrls: readonly string[] | undefined;
  private readonly options: Required<Omit<SessionsOptions, "allowedModelUrls">>;
  private readonly timer: NodeJS.Timeout;
  private closing = false;
  constructor(options: SessionsOptions) {
    this.allowedModelUrls = options.allowedModelUrls === undefined
      ? undefined
      : normalizeAllowedModelUrls(options.allowedModelUrls);
    this.options = { leaseMs: 15 * 60_000, maxActive: 8, maxRetained: 16, historyBytes: 64 * 1024 * 1024, maxCreated: 100_000, ...options };
    for (const key of ["leaseMs", "maxActive", "maxRetained", "historyBytes", "maxCreated"] as const) if (!Number.isSafeInteger(this.options[key]) || this.options[key] < 1) throw new Error(`Invalid session ${key}`);
    if (this.options.maxRetained < this.options.maxActive) throw new Error("Retained session capacity must include active sessions");
    this.timer = setInterval(() => { void this.expire(); }, Math.min(this.options.leaseMs, 10_000)); this.timer.unref();
  }
  start(owner: string, input: SessionStart): SessionSnapshot {
    if (this.closing) throw new SessionError(503, "The service is closing");
    const key = `${owner}:${input.sessionId}`, existing = this.sessions.get(key);
    if (existing) {
      if (existing.requests.get(input.requestId)?.fingerprint !== fingerprint(input)) throw new SessionError(409, "This solver session already names different work");
      existing.touched = Date.now(); return existing.snapshot();
    }
    if (this.used.has(key)) throw new SessionError(410, "This solver session expired; start a new session explicitly");
    if (this.used.size >= this.options.maxCreated) throw new SessionError(429, "The service session-identity history is full; restart the service before creating sessions");
    if (input.useCache !== undefined && typeof input.useCache !== "boolean") throw new SessionError(400, "Invalid cache preference");
    if (input.useCache && (input.settings.tool !== "optimize" || !this.options.client.loadModel)) throw new SessionError(400, "Optimization caching requires static model loading");
    replArguments(input.source.entry, ".", input.settings);
    if ([...this.sessions.values()].filter(session => session.active).length >= this.options.maxActive) throw new SessionError(429, "The active solver-session limit was reached; Quit or Kill a session first");
    if (this.sessions.size >= this.options.maxRetained) {
      const oldest = [...this.sessions.entries()].filter(([, session]) => !session.active).sort((a, b) => a[1].touched - b[1].touched)[0];
      if (oldest) this.sessions.delete(oldest[0]);
      else throw new SessionError(429, "The retained session limit was reached");
    }
    if (input.reloadFrom === input.sessionId) throw new SessionError(409, "A session cannot replace itself");
    const parent = input.reloadFrom === undefined ? null : this.get(owner, input.reloadFrom);
    if (parent && input.settings.tool === "optimize") throw new SessionError(409, "Optimization requires a new run, not a reload");
    if (parent && !input.imports) throw new SessionError(409, "Reload requires captured imports for the source being loaded");
    const session = new ManagedSession(owner, input, this.options.client, this.options.historyBytes, parent, this.cache, this.allowedModelUrls);
    this.sessions.set(key, session); this.used.add(key); return session.snapshot();
  }
  // [impl->req~configuration-reset~1]
  capturedImports(owner: string, id: string, source: SourceDocument, ref: Pick<SourceClosure, "inputDigest" | "digest">): SourceClosure | null {
    return this.get(owner, id).capturedImports(source, ref);
  }
  // [impl->req~session-reload~1]
  retryStart(owner: string, input: SessionStartReference): SessionSnapshot | null {
    const existing = this.sessions.get(`${owner}:${input.sessionId}`);
    if (!existing) return null;
    if (!existing.matchesReference(input)) throw new SessionError(409, "This solver session already names different work");
    existing.touched = Date.now(); return existing.snapshot();
  }
  private get(owner: string, id: string): ManagedSession {
    const session = this.sessions.get(`${owner}:${id}`);
    if (!session) throw new SessionError(404, "No retained solver session belongs to this tab; start a new session explicitly");
    return session;
  }
  action(owner: string, id: string, requestId: string, action: unknown): SessionSnapshot { return this.get(owner, id).action(requestId, action); }
  poll(owner: string, id: string, after: number): SessionPoll { return this.get(owner, id).poll(after); }
  private async expire(): Promise<void> {
    const now = Date.now();
    await Promise.all([...this.sessions].map(async ([key, session]) => {
      if (now - session.touched < this.options.leaseMs) return;
      if (session.active) { await session.shutdown("expired"); session.touched = Date.now(); }
      else this.sessions.delete(key);
    }));
  }
  stats(): { active: number; retained: number; maxActive: number; maxRetained: number; leaseMs: number } {
    let active = 0;
    for (const session of this.sessions.values()) if (session.active) active++;
    return {
      active,
      retained: this.sessions.size,
      maxActive: this.options.maxActive,
      maxRetained: this.options.maxRetained,
      leaseMs: this.options.leaseMs,
    };
  }
  async close(): Promise<void> {
    this.closing = true; clearInterval(this.timer);
    await Promise.all([...this.sessions.values()].map(session => session.shutdown()));
    this.cache.clear();
  }
}
