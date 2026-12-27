import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import type { RunIdentity, SolverSettings, SourceClosure, SourceDocument } from "../src/toolchain/contract.ts";
import { ReplProcess } from "./repl-process.ts";
import type { ReplEnd, ReplExit, ReplOptions, ReplReply } from "./repl-process.ts";

export interface NativeSessionExit extends ReplExit { readonly cleanupError?: string }
export interface NativeSessionReply extends ReplReply {
  readonly identity: RunIdentity;
  readonly exit?: NativeSessionExit;
}

/** Internal adapter. The HTTP service must expose typed actions, never arbitrary REPL input. */
// [impl->req~session-source~1]
export class NativeSession {
  readonly identity: RunIdentity;
  readonly source: SourceDocument;
  readonly requested: Readonly<SolverSettings>;
  readonly closure: SourceClosure;
  readonly started: Promise<NativeSessionReply>;
  readonly closed: Promise<NativeSessionExit>;
  private readonly process: ReplProcess;
  private readonly scopeFile: string;

  constructor(command: string, args: readonly string[], captured: {
    identity: RunIdentity; source: SourceDocument; requested: Readonly<SolverSettings>; closure: SourceClosure;
  }, options: ReplOptions, cleanup: () => Promise<void>) {
    this.identity = captured.identity; this.source = captured.source; this.requested = captured.requested;
    this.closure = Object.freeze({ ...captured.closure, files: Object.freeze(captured.closure.files.map(file => Object.freeze({ ...file }))) });
    this.scopeFile = path.join(options.cwd, captured.closure.entry.replace(/\.cfr$/, ".cfr-scope"));
    this.process = new ReplProcess(command, args, options);
    this.closed = this.process.closed.then(async exit => {
      try { await cleanup(); return exit; }
      catch (error) { return { ...exit, cleanupError: error instanceof Error ? error.message : String(error) }; }
    });
    this.started = this.process.started.then(reply => this.result(reply));
  }

  get ready(): boolean { return this.process.ready; }
  get alive(): boolean { return this.process.alive; }
  get pid(): number | undefined { return this.process.pid; }

  // [impl->req~session-controls~1]
  async savedScopes(): Promise<string> {
    if (!this.ready) throw new Error("The native session is not ready to read saved scopes");
    if ((await stat(this.scopeFile)).size > 16 * 1024 * 1024) throw new Error("The saved scope metadata exceeds its limit");
    return readFile(this.scopeFile, "utf8");
  }

  command(line: string): Promise<NativeSessionReply> {
    return this.process.command(line).then(reply => this.result(reply));
  }
  async terminate(reason: Exclude<ReplEnd, "exited" | "spawn-error"> = "killed"): Promise<NativeSessionExit> {
    await this.process.terminate(reason);
    return this.closed;
  }
  private async result(reply: ReplReply): Promise<NativeSessionReply> {
    const exit = reply.exit ? await this.closed : undefined;
    return { ...reply, identity: this.identity, ...(exit ? { exit } : {}) };
  }
}
