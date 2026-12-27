import { readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { DeclarationMetadata, ResolvedBackend } from "../src/sessions/contract.ts";
import type { RunIdentity, SolverSettings, SourceClosure, SourceDocument } from "../src/toolchain/contract.ts";
import { ReplProcess } from "./repl-process.ts";
import { ResultSchema } from "../src/results/schema.ts";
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
  readonly declarations: DeclarationMetadata;
  readonly z3Domain: "source" | "choco-range" | null;
  readonly started: Promise<NativeSessionReply>;
  readonly closed: Promise<NativeSessionExit>;
  private readonly process: ReplProcess;
  private readonly scopeFile: string;

  constructor(command: string, args: readonly string[], captured: {
    identity: RunIdentity; source: SourceDocument; requested: Readonly<SolverSettings>; closure: SourceClosure; declarations: DeclarationMetadata; z3Domain?: "source" | "choco-range" | null;
  }, options: ReplOptions, cleanup: () => Promise<void>) {
    this.z3Domain = captured.z3Domain ?? null;
    this.identity = captured.identity; this.source = captured.source; this.requested = captured.requested;
    this.closure = Object.freeze({ ...captured.closure, files: Object.freeze(captured.closure.files.map(file => Object.freeze({ ...file }))) });
    this.declarations = Object.freeze({ ...(captured.declarations.objectives === undefined ? {} : { objectives: Object.freeze(captured.declarations.objectives.map(o => Object.freeze({ ...o }))) }), ...(captured.declarations.alloyEscapes === undefined ? {} : { alloyEscapes: captured.declarations.alloyEscapes }), ...(captured.declarations.assertions === undefined ? {} : { assertions: Object.freeze(captured.declarations.assertions.map(a => Object.freeze({ ...a }))) }), error: captured.declarations.error, ...(captured.declarations.alloyTemporal === undefined ? {} : { alloyTemporal: captured.declarations.alloyTemporal }), ...(captured.declarations.traceLength === undefined ? {} : { traceLength: captured.declarations.traceLength }), ...(captured.declarations.temporal === undefined ? {} : { temporal: captured.declarations.temporal }), qualityAttributes: Object.freeze([...(captured.declarations.qualityAttributes ?? [])]), declarations: new ResultSchema(captured.declarations.declarations).declarations });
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

  // [impl->req~session-scope-transfer~1]
  async restoreScopes(backend: ResolvedBackend, named: Readonly<Record<string, number>>, defaultScope: number): Promise<NativeSessionReply> {
    if (!this.ready) throw new Error("The native session is not ready to restore scopes");
    if (!Number.isSafeInteger(defaultScope) || defaultScope < 0 || defaultScope > 2147483647) throw new Error("Invalid retained default scope");
    const known = new Set(this.declarations.declarations.map(d => d.uid));
    const entries: ({ lpqName: string; scope: number } | { defaultScope: number })[] = [];
    for (const [uid, scope] of Object.entries(named)) {
      if (!known.has(uid) || /[\s\0]/u.test(uid) || !Number.isSafeInteger(scope) || scope < 0 || scope > 2147483647) throw new Error("Invalid retained declaration scope");
      entries.push({ lpqName: uid, scope });
    }
    entries.push(backend === "alloy" ? { lpqName: "", scope: defaultScope } : { defaultScope });
    const text = JSON.stringify(entries);
    if (Buffer.byteLength(text) > 16 * 1024 * 1024) throw new Error("Retained scopes exceed their limit");
    await writeFile(this.scopeFile, text);
    return this.command(backend === "alloy" ? "loadScopes" : "r");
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
