import { randomUUID, createHash } from "node:crypto";
import type { NativeSession, NativeSessionExit, NativeSessionReply } from "./native-session.ts";
import type { ClaferToolchain } from "./toolchain.ts";
import type { RawOutput, RunIdentity, SolverSettings, SourceClosure, SourceDocument } from "../src/toolchain/contract.ts";
import { TOOLCHAIN } from "../src/toolchain/contract.ts";
import { replArguments } from "../src/toolchain/commands.ts";
import type { SessionAction, SessionEvent, SessionEventPayload, SessionGeneration, SessionPoll, SessionRequestState, SessionSnapshot } from "../src/sessions/contract.ts";
import { effectiveBounds, scopeCommand, sessionAction, sessionBackend, sessionSolutions } from "../src/sessions/protocol.ts";

export interface SessionToolchain { openSession: ClaferToolchain["openSession"] }
export class SessionError extends Error {
  readonly status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}
export interface SessionStart {
  readonly sessionId: string;
  readonly requestId: string;
  readonly source: SourceDocument;
  readonly settings: SolverSettings;
  readonly imports?: SourceClosure;
}
interface Request { fingerprint: string; state: SessionRequestState }
function canonical(value: unknown): string {
  if (!value || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`).join(",")}}`;
}
function fingerprint(value: unknown): string { return createHash("sha256").update(canonical(value)).digest("hex"); }
function message(error: unknown): string { return error instanceof Error ? error.message : String(error); }

// [impl->req~session-controls~1]
// [impl->req~session-recovery~1]
class ManagedSession {
  readonly id: string;
  readonly owner: string;
  readonly source: SourceDocument;
  readonly requests = new Map<string, Request>();
  touched = Date.now();
  private readonly client: SessionToolchain;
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
  private forcedReason: string | null = null;
  private closedEvent = false;

  constructor(owner: string, input: SessionStart, client: SessionToolchain, historyLimit: number) {
    this.owner = owner; this.id = input.sessionId; this.client = client; this.historyLimit = historyLimit;
    this.startInput = structuredClone(input); this.source = this.startInput.source;
    this.generation = { id: randomUUID(), documentId: this.source.documentId, revision: this.source.revision, entry: this.source.entry,
      requested: this.startInput.settings, identity: null, backend: null, bounds: null, boundsRevision: 0, records: 0, epochRecords: 0, outcome: null };
    this.request = { requestId: input.requestId, action: { kind: "start" }, status: "running", message: null };
    this.requests.set(input.requestId, { fingerprint: fingerprint(input), state: this.request });
    this.emit({ kind: "generation", generation: this.generation, source: this.source });
    if (!this.active) return;
    this.run(async () => {
      const opened = await this.client.openSession(this.source, this.startInput.settings, {
        ...(this.startInput.imports ? { imports: this.startInput.imports } : {}), signal: this.abort.signal,
        onOutput: output => this.output(output), maxOutputBytes: Math.floor(historyLimit / 4),
      });
      this.identity(opened.identity);
      if (!opened.session) {
        this.notice = opened.imports.error ?? (opened.imports.stderr || opened.imports.stdout || `Import capture ${opened.imports.end}`);
        this.forcedReason ??= opened.imports.end === "exited" ? "tool-error" : opened.imports.end;
        return;
      }
      this.native = opened.session;
      this.emit({ kind: "imports", generationId: this.generation.id, closure: this.native.closure });
      void this.native.closed.then(exit => { if (!this.task) this.close(exit); });
      const first = await this.native.started;
      this.generation = { ...this.generation, backend: sessionBackend(first) };
      if (first.end === "ready" && !this.stopRequested && !this.quitRequested) {
        try { await this.readBounds(null); } catch (error) { this.notice = message(error); }
      }
      const outcome = this.solutions(first);
      if (outcome === "instances") await this.enumerate(this.startInput.settings.limit - 1);
    });
  }

  get active(): boolean { return this.state !== "closed"; }
  snapshot(): SessionSnapshot {
    return structuredClone({ sessionId: this.id, state: this.state, generation: this.generation, request: this.request,
      message: this.notice, exit: this.exit, cursor: this.history.length });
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
  private run(work: () => Promise<void>): void {
    this.task = Promise.resolve().then(work).catch(error => {
      this.notice = message(error);
      this.updateRequest({ ...this.request, status: "failed", message: this.notice });
    }).then(async () => {
      if (this.quitRequested && this.native?.ready && !this.forcedReason) await this.native.command("q");
      if (this.request.status === "running") this.updateRequest({ ...this.request,
        status: this.stopRequested && !this.quitRequested ? "stopped" : "finished", message: this.notice });
      if (this.native?.alive && this.native.ready && !this.forcedReason) this.state = "ready";
      else this.close(this.native ? await this.native.closed : null);
    }).catch(async error => {
      this.notice = message(error); this.force("tool-error", this.notice);
      this.close(this.native ? await this.native.terminate("cancelled") : null);
    }).finally(() => { this.task = null; });
  }
  private close(exit: NativeSessionExit | null): void {
    if (this.closedEvent) return;
    this.state = "closed"; this.closedEvent = true; this.exit = exit;
    if (this.request.status === "running") this.updateRequest({ ...this.request, status: "failed", message: this.notice ?? "The solver closed" });
    const reason = this.forcedReason ?? (exit?.end === "exited" && exit.code === 0 && this.quitRequested ? "quit" : exit?.end ?? "tool-error");
    if (exit?.cleanupError) this.notice = `Source cleanup failed: ${exit.cleanupError}`;
    else if (exit && (exit.code !== 0 || exit.end !== "exited") && !this.notice) this.notice = exit.error ?? `Solver ${exit.end}${exit.code === null ? "" : ` (exit ${exit.code})`}`;
    this.emit({ kind: "closed", reason, message: this.notice, exit }, true);
  }
  private force(reason: string, notice: string | null): void {
    if (!this.active || this.forcedReason) return;
    this.forcedReason = reason; this.notice = notice; this.state = "closing"; this.stopRequested = true;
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
      const scopes = await this.reply("scope");
      if (scopes.end !== "ready") throw new Error(`Scope inspection ${scopes.end}`);
      const extra = await this.reply(backend === "choco" ? "O" : backend === "alloy" ? "c" : "saveScopes");
      if (extra.end !== "ready") throw new Error(`Bounds inspection ${extra.end}`);
      const bounds = effectiveBounds(backend, scopes.stdout, extra.stdout, backend === "z3" ? await this.native!.savedScopes() : undefined);
      this.generation = { ...this.generation, bounds };
      this.emit({ kind: "bounds", generationId: this.generation.id, boundsRevision: this.generation.boundsRevision, requested, effective: bounds, message: null });
    } catch (error) {
      this.emit({ kind: "bounds", generationId: this.generation.id, boundsRevision: this.generation.boundsRevision, requested, effective: null, message: message(error) });
      throw error;
    }
  }
  private solutions(reply: NativeSessionReply) {
    const { records, outcome } = sessionSolutions(reply, this.generation.epochRecords);
    if (!this.emit({ kind: "solutions", generationId: this.generation.id, identity: reply.identity,
      boundsRevision: this.generation.boundsRevision, bounds: this.generation.bounds, records, outcome })) {
      this.generation = { ...this.generation, outcome: "output-limit" }; return "output-limit";
    }
    this.generation = { ...this.generation, outcome, records: this.generation.records + records.length,
      epochRecords: this.generation.epochRecords + records.length };
    return outcome;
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
    if (action.kind === "stop" && (!this.task || !["start", "next"].includes(this.request.action.kind))) throw new SessionError(409, "No batch is running");
    if (!["stop", "quit", "kill"].includes(action.kind) && (this.task || !this.native?.ready)) throw new SessionError(409, "The solver is busy");
    let command: string | undefined;
    if (!["next", "bounds", "stop", "quit", "kill"].includes(action.kind)) {
      if (!this.generation.backend || !this.generation.bounds) throw new SessionError(409, "Refresh effective bounds before changing settings");
      command = scopeCommand(action, this.generation.backend, this.generation.bounds);
    }
    const request: SessionRequestState = { requestId, action, status: "running", message: null };
    this.requests.set(requestId, { fingerprint: signature, state: request }); this.touched = Date.now();
    if (["stop", "quit", "kill"].includes(action.kind)) {
      if (action.kind === "kill") this.force("killed", "Solver killed; completed results retained");
      else {
        this.stopRequested = true;
        if (action.kind === "quit") this.quitRequested = true;
        this.state = action.kind === "quit" ? "closing" : "stopping";
        if (!this.task) this.run(async () => {});
      }
      this.updateRequest({ ...request, status: "finished" });
      return this.snapshot();
    }
    this.stopRequested = false; this.quitRequested = false; this.notice = null;
    this.request = request; this.state = "busy"; this.emit({ kind: "request", request });
    this.run(async () => {
      if (action.kind === "next") await this.enumerate(action.count);
      else if (action.kind === "bounds") await this.readBounds(null);
      else {
        this.generation = { ...this.generation, boundsRevision: this.generation.boundsRevision + 1, epochRecords: 0, outcome: null, bounds: null };
        const result = await this.reply(command!);
        if (result.end !== "ready") throw new Error(`Scope change ${result.end}; see Output`);
        await this.readBounds(action);
      }
    });
    return this.snapshot();
  }
}

export interface SessionsOptions {
  readonly client: SessionToolchain;
  readonly leaseMs?: number;
  readonly maxActive?: number;
  readonly maxRetained?: number;
  readonly historyBytes?: number;
  readonly maxCreated?: number;
}

// [impl->req~session-recovery~1]
export class SolverSessions {
  readonly serviceId = randomUUID();
  private readonly used = new Set<string>();
  private readonly sessions = new Map<string, ManagedSession>();
  private readonly options: Required<SessionsOptions>;
  private readonly timer: NodeJS.Timeout;
  private closing = false;
  constructor(options: SessionsOptions) {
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
    replArguments(input.source.entry, ".", input.settings);
    if ([...this.sessions.values()].filter(session => session.active).length >= this.options.maxActive) throw new SessionError(429, "The active solver-session limit was reached; Quit or Kill a session first");
    if (this.sessions.size >= this.options.maxRetained) {
      const oldest = [...this.sessions.entries()].filter(([, session]) => !session.active).sort((a, b) => a[1].touched - b[1].touched)[0];
      if (oldest) this.sessions.delete(oldest[0]);
      else throw new SessionError(429, "The retained session limit was reached");
    }
    const session = new ManagedSession(owner, input, this.options.client, this.options.historyBytes);
    this.sessions.set(key, session); this.used.add(key); return session.snapshot();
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
  async close(): Promise<void> {
    this.closing = true; clearInterval(this.timer);
    await Promise.all([...this.sessions.values()].map(session => session.shutdown()));
  }
}
