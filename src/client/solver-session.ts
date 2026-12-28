import type { Operation } from "../workspace/workspace.ts";
import type { Workspace } from "../workspace/workspace.ts";
import type { SessionAction, SessionPoll } from "../sessions/contract.ts";
import { sessionAction } from "../sessions/protocol.ts";

class ResponseError extends Error {
  readonly status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}
interface Pending { route: "start" | "action"; body: Record<string, unknown> }

// [impl->req~session-recovery~1]
// [impl->req~session-dock~1]
export class SolverSessionClient {
  private readonly workspace: Workspace;
  private readonly operation: Operation;
  private readonly origin: string;
  private readonly changed: () => void;
  private serviceId: string | null = null;
  private cursor = 0;
  private readonly sending = new Set<Promise<void>>();
  private readonly pending = new Map<string, Pending>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private polling: Promise<void> | null = null;
  private reconnecting = false;
  private disconnected = false;
  private disposed = false;
  private closed = false;
  private readonly abort = () => { void this.dispose(); };
  constructor(origin: string, workspace: Workspace, operation: Operation, changed: () => void = () => {}) {
    if (operation.kind !== "session") throw new Error("A solver session operation is required");
    this.origin = origin; this.workspace = workspace; this.operation = operation; this.changed = changed;
  }
  private connection(state: "connecting" | "connected" | "disconnected" | "lost", message: string | null = null): void {
    if (this.disposed) return;
    this.disconnected = state === "disconnected" || state === "lost";
    this.workspace.sessionConnection(this.operation.ticket, state, message); this.changed();
  }
  private async post(route: string, body: Record<string, unknown>): Promise<any> {
    const response = await fetch(`${this.origin}/api/session/${route}`, { method: "POST",
      headers: { "Content-Type": "application/json", "X-Workbench-Session": this.workspace.sessionId },
      body: JSON.stringify({ ...body, ...(this.serviceId ? { serviceId: this.serviceId } : {}) }), signal: AbortSignal.timeout(10_000) });
    const raw = await response.text();
    let result: any;
    try { result = JSON.parse(raw); }
    catch {
      if (!response.ok) throw new ResponseError(response.status, `Solver service request failed (${response.status}${response.statusText ? ` ${response.statusText}` : ""})`);
      throw new Error("Solver service returned an invalid JSON response");
    }
    if (!response.ok) throw new ResponseError(response.status, (typeof result?.error === "string" && result.error) ? result.error : `Solver service request failed (${response.status})`);
    return result;
  }
  private async hello(): Promise<void> {
    const result = await this.post("hello", {});
    if (typeof result.serviceId !== "string" || !result.serviceId) throw new Error("Invalid solver service identity");
    if (this.serviceId && this.serviceId !== result.serviceId) throw new ResponseError(410, "The solver service restarted. Retained results are still visible; start a new session explicitly.");
    this.serviceId = result.serviceId;
  }
  async start(): Promise<void> {
    if (!this.workspace.claimOperation(this.operation)) return;
    this.operation.signal.addEventListener("abort", this.abort, { once: true });
    if (this.operation.signal.aborted) { await this.dispose(); return; }
    const { source, settings, imports, ticket, reloadFrom, useCache } = this.operation;
    const requestId = crypto.randomUUID();
    this.pending.set(requestId, { route: "start", body: { sessionId: ticket.operationId, requestId, source, settings, ...(useCache === undefined ? {} : { useCache }),
      ...(reloadFrom ? { reloadFrom } : {}), ...(imports ? { imports: { inputDigest: imports.inputDigest, digest: imports.digest } } : {}) } });
    await this.reconnect();
  }
  private async send(id: string, request: Pending): Promise<void> {
    const sent = this.post(request.route, request.body).then(() => { this.pending.delete(id); }).catch(error => {
      if (error instanceof ResponseError && error.status < 500) this.pending.delete(id);
      throw error;
    });
    this.sending.add(sent);
    try { await sent; } finally { this.sending.delete(sent); }
  }
  async action(raw: SessionAction): Promise<void> {
    if (this.disposed || this.closed) throw new Error("The solver session is closed");
    if (this.disconnected || this.reconnecting) throw new Error("Reconnect to the solver before sending another command");
    const action = sessionAction(raw), id = crypto.randomUUID();
    if (this.pending.size && !["stop", "quit", "kill"].includes(action.kind)) throw new Error("A solver command is awaiting acknowledgement");
    const request: Pending = { route: "action", body: { sessionId: this.operation.ticket.operationId, requestId: id, action } };
    this.pending.set(id, request);
    this.connection("connected");
    try { await this.send(id, request); await this.refresh(); }
    catch (error) {
      if (!(error instanceof ResponseError) || error.status >= 500) this.failure(error);
      else { void this.refresh(); }
      throw error;
    }
  }
  async reconnect(): Promise<void> {
    if (this.disposed || this.closed || this.reconnecting) return;
    this.reconnecting = true; clearTimeout(this.timer);
    this.connection("connecting");
    try {
      await this.polling;
      if (this.closed || this.disposed) return;
      await this.hello();
      if (this.disposed) return;
      let rejected: string | null = null;
      for (const [id, request] of this.pending) {
        if (this.disposed) return;
        try { await this.send(id, request); }
        catch (error) {
          if (request.route === "action" && error instanceof ResponseError && [400, 409, 429].includes(error.status)) rejected = error.message;
          else throw error;
        }
      }
      this.connection("connected", rejected);
      await this.refresh();
    } catch (error) { this.failure(error); }
    finally { this.reconnecting = false; }
  }
  private failure(error: unknown): void {
    clearTimeout(this.timer);
    const lost = error instanceof ResponseError && [400, 404, 409, 410, 413, 429, 501].includes(error.status);
    this.connection(lost ? "lost" : "disconnected", error instanceof Error ? error.message : String(error));
    if (lost) { this.closed = true; this.operation.signal.removeEventListener("abort", this.abort); }
  }
  async refresh(): Promise<void> {
    clearTimeout(this.timer);
    if (this.polling) { await this.polling; if (!this.disposed && !this.closed && !this.disconnected) return this.refresh(); return; }
    if (this.disposed || this.closed || this.disconnected) return;
    this.polling = this.poll();
    try { await this.polling; } finally { this.polling = null; }
  }
  private async poll(): Promise<void> {
    try {
      let result: SessionPoll;
      do {
        result = await this.post("poll", { sessionId: this.operation.ticket.operationId, after: this.cursor });
        if (this.disposed) return;
        if (!this.workspace.sessionEvents(this.operation.ticket, result)) throw new ResponseError(400, "Solver events do not match this source/session or replay cursor");
        this.cursor = result.cursor; this.changed();
      } while (result.more);
      this.closed = result.snapshot.state === "closed";
      if (this.closed) this.operation.signal.removeEventListener("abort", this.abort);
      else this.timer = setTimeout(() => { void this.refresh(); }, result.snapshot.state === "ready" ? 5000 : 100);
    } catch (error) { this.failure(error); }
  }
  /** Source replacement relinquishes this exact process; a network failure leaves its bounded lease. */
  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true; clearTimeout(this.timer); this.operation.signal.removeEventListener("abort", this.abort);
    await Promise.allSettled([...this.sending]);
    if (this.serviceId && !this.closed) {
      try { await this.post("action", { sessionId: this.operation.ticket.operationId, requestId: crypto.randomUUID(), action: { kind: "kill" } }); }
      catch { /* The disconnected lease still bounds a process whose service cannot be reached. */ }
    }
  }
}
