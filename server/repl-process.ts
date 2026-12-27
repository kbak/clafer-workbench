import { spawn } from "node:child_process";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import type { ProcessEnd, RawOutput } from "../src/toolchain/contract.ts";

export type ReplEnd = ProcessEnd | "killed" | "protocol-error";
export interface ReplExit { readonly end: ReplEnd; readonly code: number | null; readonly signal: NodeJS.Signals | null; readonly error?: string }
export interface ReplReply {
  readonly end: "ready" | ReplEnd;
  readonly boundary: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly exit?: ReplExit;
}
export interface ReplOptions {
  readonly cwd: string;
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
  readonly maxOutputBytes?: number;
  readonly onOutput?: (output: RawOutput & { readonly boundary: number }) => void;
}
interface Pending {
  resolve(reply: ReplReply): void;
  readonly stdout: string[];
  readonly stderr: string[];
  readonly boundary: number;
  readonly timer: NodeJS.Timeout;
}

/** One real native REPL process; no prompt matching or synthetic solver outcomes. */
// [impl->req~session-process~1]
export class ReplProcess {
  readonly started: Promise<ReplReply>;
  readonly closed: Promise<ReplExit>;
  private readonly options: ReplOptions;
  private readonly timeoutMs: number;
  private readonly maxOutputBytes: number;
  private readonly decoders = { stdout: new StringDecoder("utf8"), stderr: new StringDecoder("utf8") };
  private child?: ChildProcessWithoutNullStreams;
  private pending: Pending | undefined;
  private resolveClosed!: (exit: ReplExit) => void;
  private exit?: ReplExit;
  private reason: ReplEnd = "exited";
  private error?: string;
  private input = "";
  private nextBoundary = 0;
  private sequence = 0;
  private bytes = 0;
  private returned = false;
  private escalation?: NodeJS.Timeout;

  constructor(command: string, args: readonly string[], options: ReplOptions) {
    this.options = Object.freeze({ ...options }); this.timeoutMs = options.timeoutMs ?? 60_000;
    this.maxOutputBytes = options.maxOutputBytes ?? 64 * 1024 * 1024;
    if (!Number.isSafeInteger(this.timeoutMs) || this.timeoutMs < 1 || this.timeoutMs > 2147483647 || !Number.isSafeInteger(this.maxOutputBytes) || this.maxOutputBytes < 1) {
      throw new RangeError("Use a REPL command deadline from 1 to 2147483647 ms and a positive output budget");
    }
    this.closed = new Promise(resolve => { this.resolveClosed = resolve; });
    this.started = this.waitForBoundary();
    if (options.signal?.aborted) {
      this.reason = "cancelled"; this.finish(null, null); return;
    }
    const child = this.child = spawn(command, [...args], { cwd: options.cwd, shell: false,
      detached: process.platform !== "win32", stdio: ["pipe", "pipe", "pipe"] });
    child.stdout.on("data", (chunk: Buffer) => this.receive(chunk));
    child.stderr.on("data", (chunk: Buffer) => this.output("stderr", chunk));
    child.stdin.on("error", error => {
      if (this.exit || this.returned || this.reason !== "exited") return;
      this.error ??= error.message; void this.terminate("protocol-error");
    });
    child.on("error", error => { this.error = error.message; if (this.reason === "exited") this.reason = "spawn-error"; });
    child.on("close", (code, signal) => this.finish(code, signal));
    options.signal?.addEventListener("abort", this.abort, { once: true });
    if (options.signal?.aborted) this.abort();
  }

  get ready(): boolean { return !this.exit && !this.pending && !this.returned && this.reason === "exited"; }
  get alive(): boolean { return !this.exit; }
  get pid(): number | undefined { return this.child?.pid; }
  private abort = () => { void this.terminate("cancelled"); };

  private waitForBoundary(): Promise<ReplReply> {
    return new Promise(resolve => {
      const timer = setTimeout(() => { void this.terminate("timed-out"); }, this.timeoutMs); timer.unref();
      this.pending = { resolve, timer, boundary: this.nextBoundary, stdout: [], stderr: [] };
    });
  }

  command(line: string): Promise<ReplReply> {
    if (!this.ready) throw new Error("The solver must be ready before another command is sent");
    if (/[\r\n\0]/.test(line) || Buffer.byteLength(line) > 4096) throw new Error("A REPL command must be one bounded line");
    const result = this.waitForBoundary();
    this.child!.stdin.write(line + "\n");
    return result;
  }

  private receive(chunk: Buffer): void {
    if (this.reason !== "exited") return;
    this.input += chunk.toString("latin1"); // The framing protocol is ASCII; model bytes are base64.
    let newline: number;
    while ((newline = this.input.indexOf("\n")) >= 0 && this.reason === "exited") {
      const line = this.input.slice(0, newline); this.input = this.input.slice(newline + 1);
      try {
        const frame = JSON.parse(line) as Record<string, unknown>;
        if (this.returned) throw new Error("REPL output after its return boundary");
        if (frame.type === "output" && (frame.stream === "stdout" || frame.stream === "stderr") && typeof frame.data === "string") {
          const bytes = Buffer.from(frame.data, "base64");
          if (bytes.toString("base64") !== frame.data) throw new Error("Invalid base64 in REPL output");
          this.output(frame.stream, bytes);
        } else if (frame.type === "ready" && Number.isSafeInteger(frame.boundary) && frame.boundary === this.nextBoundary && this.pending) {
          const pending = this.pending; this.pending = undefined; this.nextBoundary++;
          clearTimeout(pending.timer);
          pending.resolve({ end: "ready", boundary: pending.boundary, stdout: pending.stdout.join(""), stderr: pending.stderr.join("") });
        } else if (frame.type === "returned" && !this.returned) {
          this.returned = true;
        } else throw new Error("Unexpected REPL frame or command boundary");
      } catch (error) { this.error = error instanceof Error ? error.message : String(error); void this.terminate("protocol-error"); }
    }
    if (this.input.length > Math.ceil(this.maxOutputBytes * 4 / 3) + 1024) void this.terminate("output-limit");
  }

  private output(stream: "stdout" | "stderr", chunk: Buffer): void {
    const remaining = Math.max(0, this.maxOutputBytes - this.bytes);
    this.bytes += chunk.length;
    this.emit(stream, this.decoders[stream].write(chunk.subarray(0, remaining)));
    if (this.bytes > this.maxOutputBytes) void this.terminate("output-limit");
  }
  private emit(stream: "stdout" | "stderr", text: string): void {
    if (!text) return;
    this.pending?.[stream].push(text);
    try { this.options.onOutput?.({ sequence: this.sequence++, stream, text, boundary: this.pending?.boundary ?? this.nextBoundary - 1 }); }
    catch (error) { this.error = String(error); void this.terminate("consumer-error"); }
  }
  private signal(signal: NodeJS.Signals): void {
    if (!this.child?.pid) return;
    try {
      if (process.platform === "win32") this.child.kill(signal);
      else process.kill(-this.child.pid, signal);
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ESRCH") this.error ??= String(error); }
  }

  /** Force Kill is immediate; cancellation/deadline use termination with a short grace interval. */
  terminate(reason: Exclude<ReplEnd, "exited" | "spawn-error"> = "killed"): Promise<ReplExit> {
    if (this.exit || this.reason !== "exited") return this.closed;
    this.reason = reason;
    this.signal(reason === "killed" ? "SIGKILL" : "SIGTERM");
    if (reason !== "killed") { this.escalation = setTimeout(() => this.signal("SIGKILL"), 250); this.escalation.unref(); }
    return this.closed;
  }
  private finish(code: number | null, signal: NodeJS.Signals | null): void {
    if (this.exit) return;
    this.emit("stdout", this.decoders.stdout.end()); this.emit("stderr", this.decoders.stderr.end());
    if (this.reason !== "exited" && this.reason !== "spawn-error") this.signal("SIGKILL");
    clearTimeout(this.escalation); this.options.signal?.removeEventListener("abort", this.abort);
    if (this.reason === "exited" && code === 0 && (!this.returned || this.input.trim())) {
      this.reason = "protocol-error"; this.error ??= "Native REPL exited without completing its framing protocol";
    }
    this.exit = { end: this.reason, code, signal, ...(this.error ? { error: this.error } : {}) };
    const pending = this.pending; this.pending = undefined;
    if (pending) {
      clearTimeout(pending.timer);
      pending.resolve({ end: this.exit.end, exit: this.exit, boundary: pending.boundary, stdout: pending.stdout.join(""), stderr: pending.stderr.join("") });
    }
    this.resolveClosed(this.exit);
  }
}
