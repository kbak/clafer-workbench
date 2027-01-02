import { renderSolution } from "./solution-view.ts";
import type { SolutionViewRequest, SolutionViews } from "../src/results/views.ts";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, mkdir, writeFile, readFile, rm, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { TOOLCHAIN } from "../src/toolchain/contract.ts";
import type { LoadedModel, LoadedSource, CompileAllResult, SourceClosure, CompileResult, CompilerOptions, CompilerFormat, RawOutput, RunIdentity, SolverSettings, SolveResult, SourceDocument, ProcessResult, Tool } from "../src/toolchain/contract.ts";
import { compilerArguments, solverArguments, replArguments } from "../src/toolchain/commands.ts";
import { observedBackend, readSolutions, solveOutcome } from "../src/toolchain/protocol.ts";
import { captureImports, stagedSource, originalDiagnostics, importArguments } from "./imports.ts";
import { stageExamples } from "./examples.ts";
import { collectCompilation, clearCompilerMetadata, compilerDiagnostics } from "./compiler.ts";
import { runProcess } from "./process.ts";
import { NativeSession } from "./native-session.ts";
import { declarations } from "./declarations.ts";
import { loadAllowedModelUrl, normalizeAllowedModelUrls, parseAllowedModelUrlPrefixes } from "./url-policy.ts";
import type { DeclarationMetadata } from "../src/sessions/contract.ts";

// [impl->req~configuration-batches~1]
function effectiveTemporal(metadata: DeclarationMetadata, backend: SolverSettings["backend"]): boolean | undefined {
  if (metadata.error) return false;
  if (metadata.temporal !== true) return metadata.temporal;
  return (backend === "alloy" || backend === "auto") && metadata.alloyTemporal === false ? false : true;
}

// [impl->req~optimization-session~1]
function originalMetadata(metadata: DeclarationMetadata, closure: SourceClosure): DeclarationMetadata {
  const map = new Map(closure.files.map(file => [file.path, file.id]));
  const resolve = (file: string) => map.get(file) ?? file;
  return Object.freeze({
    ...metadata,
    ...(metadata.assertions ? { assertions: Object.freeze(metadata.assertions.map(a => Object.freeze({ ...a, file: resolve(a.file) }))) } : {}),
    ...(metadata.objectives ? { objectives: Object.freeze(metadata.objectives.map(o => Object.freeze({ ...o, file: resolve(o.file) }))) } : {}),
  });
}

export interface ToolchainInstallation {
  readonly sourceRoot: string;
  readonly compilerJar: string;
  readonly solverJar: string;
  readonly java?: string;
}

export interface ToolchainOptions {
  readonly allowedModelUrls?: readonly string[];
}

export interface RunOptions {
  readonly tool?: Tool;
  readonly imports?: SourceClosure;
  readonly compiler?: CompilerOptions;
  readonly allowedModelUrls?: readonly string[];
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
  readonly maxOutputBytes?: number;
  readonly onOutput?: (event: RawOutput & { readonly identity: RunIdentity }) => void;
}

export interface SessionRunOptions extends RunOptions {
  /** Internal reload policy, never a user-provided arbitrary native command. */
  readonly retainedZ3Domain?: "source" | "choco-range";
}

// [impl->req~native-source-identity~1]
function snapshot(source: SourceDocument): { identity: RunIdentity; source: SourceDocument } {
  if (!source.documentId || !Number.isSafeInteger(source.revision) || source.revision < 0) {
    throw new TypeError("Document identity and a nonnegative source revision are required");
  }
  const files = Object.freeze({ ...source.files });
  for (const [name, contents] of Object.entries(files)) {
    if (!/\.cfr$/iu.test(name) || name.includes("\\") || name.includes(":" ) || name.includes("\0") ||
        name.startsWith("/") || name.split("/").some((part) => part === "" || part === "." || part === "..") ||
        typeof contents !== "string") {
      throw new TypeError("Source files must have relative .cfr paths and text contents");
    }
  }
  if (!Object.hasOwn(files, source.entry)) throw new TypeError("Entry is not present in the source bundle");
  if (source.importBase) {
    const url = new URL(source.importBase);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.hash) throw new TypeError("Import base must be a public HTTP(S) URL without credentials");
  }
  const digest = createHash("sha256").update(JSON.stringify({ entry: source.entry,
    importBase: source.importBase ?? null, files: Object.entries(files).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0) })).digest("hex");
  return { identity: Object.freeze({ runId: randomUUID(), documentId: source.documentId, revision: source.revision,
    sourceDigest: digest, toolchainRevision: TOOLCHAIN.revision }), source: Object.freeze({ ...source, files }) };
}

async function createWorkspace(source: SourceDocument, tool?: Tool): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), "clafer-run-"));
  try {
    for (const [name, text] of Object.entries(source.files)) {
      const target = path.join(root, name);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, text, { flag: "wx" });
    }
    if (Object.values(source.files).some(text => text.includes("Examples/"))) {
      await stageExamples(root, tool);
    }
    return root;
  } catch (error) { await rm(root, { recursive: true, force: true }); throw error; }
}

async function withWorkspace<T>(source: SourceDocument, action: (entry: string, root: string) => Promise<T>, tool?: Tool): Promise<T> {
  const root = await createWorkspace(source, tool);
  try { return await action(path.join(root, source.entry), root); }
  finally { await rm(root, { recursive: true, force: true }); }
}

export function installationFromRoot(root: string): ToolchainInstallation {
  return { sourceRoot: path.resolve(root), compilerJar: path.resolve(root, `frontend/target/clafer-frontend-${TOOLCHAIN.version}-jar-with-dependencies.jar`),
    solverJar: path.resolve(root, `solver/target/clafersg-${TOOLCHAIN.version}-jar-with-dependencies.jar`) };
}

export class ClaferToolchain {
  readonly installation: Readonly<ToolchainInstallation>;
  readonly allowedModelUrls: readonly string[];
  private verification: Promise<{ compiler: string; solver: string }> | undefined;

  constructor(installation: ToolchainInstallation, options: ToolchainOptions = {}) {
    this.installation = Object.freeze({ ...installation });
    this.allowedModelUrls = normalizeAllowedModelUrls(options.allowedModelUrls);
  }

  private effectiveAllowedModelUrls(options: RunOptions): readonly string[] {
    return options.allowedModelUrls !== undefined
      ? normalizeAllowedModelUrls(options.allowedModelUrls)
      : this.allowedModelUrls;
  }

  // [impl->req~native-commands~1]
  verifyInstallation(): Promise<{ compiler: string; solver: string }> {
    return this.verification ??= this.inspectInstallation();
  }

  private async inspectInstallation(): Promise<{ compiler: string; solver: string }> {
    const revision = await runProcess("git", ["rev-parse", "HEAD"], { cwd: this.installation.sourceRoot, timeoutMs: 10_000 });
    if (revision.code !== 0 || revision.stdout.trim() !== TOOLCHAIN.revision) {
      throw new Error("The installed toolchain source does not match the supported revision");
    }
    const changes = await runProcess("git", ["status", "--porcelain"], { cwd: this.installation.sourceRoot, timeoutMs: 10_000 });
    if (changes.code !== 0 || changes.stdout.trim() !== "") throw new Error("The installed toolchain source has local changes");
    const expectedVersion = new RegExp(`\\bv${TOOLCHAIN.version.replaceAll(".", "\\.")}(?:\\.|\\s|$)`);
    const versions = await Promise.all([this.installation.compilerJar, this.installation.solverJar].map(async jar => {
      await access(jar);
      const result = await runProcess(this.installation.java ?? "java", ["-jar", jar, "--version"], { cwd: tmpdir(), timeoutMs: 10_000 });
      if (result.end !== "exited" || result.code !== 0 || !expectedVersion.test(result.stdout)) {
        throw new Error(`Expected Clafer ${TOOLCHAIN.version}: ${result.stderr || result.stdout || result.error || result.end}`);
      }
      return result.stdout.trim();
    }));
    return { compiler: versions[0]!, solver: versions[1]! };
  }

  // [impl->req~source-imports~1]
  // [impl->req~deployment-rollout~1]
  async loadSourceUrl(url: string, options: RunOptions = {}): Promise<LoadedSource> {
    const allowedModelUrls = this.effectiveAllowedModelUrls(options);
    if (allowedModelUrls.length > 0) {
      await this.verifyInstallation();
      return loadAllowedModelUrl(url, parseAllowedModelUrlPrefixes(allowedModelUrls), options.signal, options.timeoutMs);
    }
    const parsed = new URL(url);
    if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password || parsed.hash) throw new Error("Use a public HTTP(S) model URL without credentials or a fragment");
    await this.verifyInstallation();
    const directory = await mkdtemp(path.join(tmpdir(), "clafer-url-"));
    try {
      const output = path.join(directory, "source.json");
      const process = await runProcess(this.installation.java ?? "java", importArguments(this.installation, ["fetch", parsed.href, output]),
        { cwd: directory, ...(options.signal ? { signal: options.signal } : {}), ...(options.timeoutMs ? { timeoutMs: options.timeoutMs } : {}) });
      if (process.end !== "exited" || process.code !== 0) throw new Error(process.stderr || process.error || `Model download ${process.end}`);
      const { text } = JSON.parse(await readFile(output, "utf8")) as { text: string };
      if (Buffer.byteLength(text, "utf8") > 2 * 1024 * 1024) throw new Error("The model exceeds the 2 MiB source limit");
      const basename = path.posix.basename(decodeURIComponent(parsed.pathname));
      const entry = /\.cfr$/iu.test(basename) && !/[\\:\0]/.test(basename) ? basename : "model.cfr";
      return { title: entry, entry, files: { [entry]: text }, importBase: parsed.href };
    } finally { await rm(directory, { recursive: true, force: true }); }
  }

  // [impl->req~solution-render~1]
  async solutionViews(request: SolutionViewRequest, options: RunOptions = {}): Promise<SolutionViews> {
    await this.verifyInstallation(); return renderSolution(this.installation, request, options);
  }

  // [impl->req~native-source-identity~1]
  // [impl->req~deployment-rollout~1]
  async compile(source: SourceDocument, format: CompilerFormat = "json", options: RunOptions = {}): Promise<CompileResult> {
    const captured = snapshot(source);
    const requested = Object.freeze({ ...options.compiler });
    const allowedModelUrls = this.effectiveAllowedModelUrls(options);
    compilerArguments(source.entry, ".", format, source.importBase, requested);
    await this.verifyInstallation();
    if (allowedModelUrls.length > 0 || options.imports) {
      options = { ...options, ...(options.imports ? { imports: structuredClone(options.imports) } : {}) };
      let sequence = 0;
      const onOutput = (event: RawOutput) => options.onOutput?.({ ...event, sequence: sequence++, identity: captured.identity });
      return withWorkspace(captured.source, async (_entry, root) => {
        const imports = await captureImports(this.installation, captured.source, captured.identity.sourceDigest, root,
          { ...options, allowedModelUrls, onOutput });
        if (!imports.closure) {
          return {
            identity: captured.identity,
            format,
            requested,
            process: imports.process,
            artifact: null,
            artifacts: [],
            diagnostics: compilerDiagnostics(captured.source, imports.process, root),
          };
        }
        const staged = stagedSource(captured.source, imports.closure);
        const process = await runProcess(this.installation.java ?? "java",
          ["-jar", this.installation.compilerJar, ...compilerArguments(staged.entry, imports.directory, format, undefined, requested)],
          { ...options, cwd: imports.directory, onOutput });
        const compiled = await collectCompilation(staged, format, process, imports.directory, options.signal);
        return {
          identity: captured.identity,
          format,
          requested,
          process,
          ...compiled,
          diagnostics: originalDiagnostics(compiled.diagnostics, imports.closure),
        };
      }, options.tool);
    }
    return withWorkspace(captured.source, async (_entry, root) => {
      const process = await runProcess(this.installation.java ?? "java",
        ["-jar", this.installation.compilerJar, ...compilerArguments(captured.source.entry, root, format, captured.source.importBase, requested)],
        { ...options, cwd: root, onOutput: event => options.onOutput?.({ ...event, identity: captured.identity }) });
      return { identity: captured.identity, format, requested, process,
        ...await collectCompilation(captured.source, format, process, root, options.signal) };
    }, options.tool);
  }

  // [impl->req~compiler-workflow~1]
  // [impl->req~source-imports~1]
  // [impl->req~deployment-rollout~1]
  async compileAll(source: SourceDocument, options: RunOptions = {}): Promise<CompileAllResult> {
    options = { ...options, ...(options.imports ? { imports: structuredClone(options.imports) } : {}) };
    const captured = snapshot(source), requested = Object.freeze({ ...options.compiler });
    const allowedModelUrls = this.effectiveAllowedModelUrls(options);
    compilerArguments(source.entry, ".", "json", source.importBase, requested);
    await this.verifyInstallation();
    let sequence = 0;
    const onOutput = (event: RawOutput) => options.onOutput?.({ ...event, sequence: sequence++, identity: captured.identity });
    return withWorkspace(captured.source, async (_entry, root) => {
      const imports = await captureImports(this.installation, captured.source, captured.identity.sourceDigest, root,
        { ...options, allowedModelUrls, onOutput });
      if (!imports.closure) return { identity: captured.identity, requested, closure: null, imports: imports.process,
        outputs: [], status: imports.process.end === "cancelled" ? "cancelled" : "failed" };
      const staged = stagedSource(captured.source, imports.closure), outputs: CompileResult[] = [];
      for (const format of ["json", "html", "clafer", "graph", "cvlgraph", "core", "alloy"] as const) {
        if (options.signal?.aborted) break;
        if (format !== "json" && format !== "html" && outputs[0]?.artifact === null) break;
        await clearCompilerMetadata(staged, imports.directory);
        const process = await runProcess(this.installation.java ?? "java",
          ["-jar", this.installation.compilerJar, ...compilerArguments(staged.entry, imports.directory, format, undefined, requested)],
          { ...options, cwd: imports.directory, onOutput });
        const compiled = await collectCompilation(staged, format, process, imports.directory, options.signal);
        outputs.push({ identity: captured.identity, format, requested, process, ...compiled,
          diagnostics: originalDiagnostics(compiled.diagnostics, imports.closure) });
        if (process.end !== "exited") break;
      }
      const status = options.signal?.aborted || outputs.some(o => o.process.end === "cancelled") ? "cancelled"
        : outputs[0]?.artifact == null ? "failed" : outputs.length === 7 && outputs.every(o => o.artifact !== null) ? "complete" : "partial";
      return { identity: captured.identity, requested, closure: imports.closure, imports: imports.process, outputs, status };
    }, options.tool);
  }

  // [impl->req~model-data~1]
  // [impl->req~deployment-rollout~1]
  async loadModel(source: SourceDocument, options: RunOptions = {}): Promise<LoadedModel> {
    options = { ...options, ...(options.imports ? { imports: structuredClone(options.imports) } : {}) };
    const captured = snapshot(source);
    const allowedModelUrls = this.effectiveAllowedModelUrls(options);
    await this.verifyInstallation();
    let sequence = 0;
    const onOutput = (event: RawOutput) => options.onOutput?.({ ...event, sequence: sequence++, identity: captured.identity });
    return withWorkspace(captured.source, async (_entry, root) => {
      const imports = await captureImports(this.installation, captured.source, captured.identity.sourceDigest, root,
        { ...options, allowedModelUrls, onOutput });
      const metadata = imports.closure ? originalMetadata(await declarations(this.installation, imports.closure.entry, { ...options, cwd: imports.directory, onOutput }, "choco"), imports.closure) : null;
      const message = metadata?.error ?? (metadata?.temporal === true ? "Optimization analysis supports static models only; use IDE for temporal exploration" : null)
        ?? (!imports.closure ? imports.process.error ?? (imports.process.stderr || `Import capture ${imports.process.end}`) : null);
      const status = options.signal?.aborted ? "cancelled" : !message && metadata?.temporal === false && metadata.objectives ? "loaded" : "failed";
      return { identity: captured.identity, closure: imports.closure, imports: imports.process, declarations: metadata, status, message };
    }, options.tool ?? "optimize");
  }

  // [impl->req~session-source~1]
  // [impl->req~deployment-rollout~1]
  async openSession(source: SourceDocument, settings: SolverSettings, options: SessionRunOptions = {}): Promise<{
    identity: RunIdentity; requested: Readonly<SolverSettings>; imports: ProcessResult; session: NativeSession | null;
  }> {
    options = { ...options, ...(options.imports ? { imports: structuredClone(options.imports) } : {}) };
    const captured = snapshot(source), requested = Object.freeze({ ...settings });
    const allowedModelUrls = this.effectiveAllowedModelUrls(options);
    replArguments(source.entry, ".", requested);
    if (options.retainedZ3Domain !== undefined && (!["source", "choco-range"].includes(options.retainedZ3Domain) || !["auto", "z3"].includes(requested.backend))) throw new Error("Invalid retained Z3 dispatch policy");
    await this.verifyInstallation();
    const root = await createWorkspace(captured.source, options.tool ?? requested.tool);
    const cleanup = () => rm(root, { recursive: true, force: true });
    let sequence = 0;
    const onOutput = (event: RawOutput) => options.onOutput?.({ ...event, sequence: sequence++, identity: captured.identity });
    try {
      const imports = await captureImports(this.installation, captured.source, captured.identity.sourceDigest, root,
        { ...options, allowedModelUrls, onOutput });
      if (!imports.closure) {
        await cleanup();
        return { identity: captured.identity, requested, imports: imports.process, session: null };
      }
      const metadata = originalMetadata(await declarations(this.installation, imports.closure.entry, { ...options, cwd: imports.directory, onOutput }, requested.backend), imports.closure);
      // [impl->req~optimization-session~1]
      if (requested.tool === "optimize" && (metadata.error || metadata.temporal !== false || !metadata.objectives)) {
        throw new Error(metadata.error ?? "Optimization supports static models only; use IDE for temporal exploration");
      }
      const classes = path.resolve(import.meta.dirname, "../dist/native");
      const session = new NativeSession(this.installation.java ?? "java", ["--enable-native-access=ALL-UNNAMED", "-cp",
        [classes, this.installation.solverJar].join(path.delimiter), "org.clafer.workbench.WorkbenchRepl",
        ...(options.retainedZ3Domain ? [`--workbench-z3-${options.retainedZ3Domain}`] : []),
        ...replArguments(imports.closure.entry, imports.directory, requested, effectiveTemporal(metadata, requested.backend))],
      { ...captured, requested, closure: imports.closure, declarations: metadata, z3Domain: options.retainedZ3Domain ?? null }, { ...options, cwd: imports.directory, onOutput }, cleanup);
      return { identity: captured.identity, requested, imports: imports.process, session };
    } catch (error) { await cleanup(); throw error; }
  }

  // [impl->req~native-source-identity~1]
  // [impl->req~native-results~1]
  // [impl->req~native-outcomes~1]
  // [impl->req~deployment-rollout~1]
  async solve(source: SourceDocument, settings: SolverSettings, options: RunOptions = {}): Promise<SolveResult> {
    options = { ...options, ...(options.imports ? { imports: structuredClone(options.imports) } : {}) };
    const captured = snapshot(source);
    const requested = Object.freeze({ ...settings });
    const allowedModelUrls = this.effectiveAllowedModelUrls(options);
    // Validate before allocating a workspace or starting a process.
    solverArguments(source.entry, ".", requested, source.importBase);
    await this.verifyInstallation();
    let sequence = 0;
    const onOutput = (event: RawOutput) => options.onOutput?.({ ...event, sequence: sequence++, identity: captured.identity });
    const { process, closure, metadata } = await withWorkspace(captured.source, async (_entry, root) => {
      const imports = await captureImports(this.installation, captured.source, captured.identity.sourceDigest, root,
        { ...options, allowedModelUrls, onOutput });
      if (!imports.closure) return { process: imports.process, closure: null, metadata: null };
      const metadata = originalMetadata(await declarations(this.installation, imports.closure.entry, { ...options, cwd: imports.directory, onOutput }, requested.backend), imports.closure);
      const process = await runProcess(this.installation.java ?? "java",
        ["--enable-native-access=ALL-UNNAMED", "-jar", this.installation.solverJar,
          ...solverArguments(imports.closure.entry, imports.directory, requested, undefined, effectiveTemporal(metadata, requested.backend))],
        { ...options, cwd: imports.directory, onOutput });
      return { process, closure: imports.closure, metadata };
    }, options.tool ?? requested.tool);
    const { records, malformed } = readSolutions(process.stdout);
    return { identity: captured.identity, requested, process, records, ...(closure ? { closure } : {}), ...(metadata ? { declarations: metadata } : {}),
      observedBackend: observedBackend(requested.backend, process.stdout, process.stderr),
      outcome: solveOutcome(process, records.length, requested.limit, malformed) };
  }
}
