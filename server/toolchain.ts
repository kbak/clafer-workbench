import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, mkdir, writeFile, rm, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { TOOLCHAIN } from "../src/toolchain/contract.ts";
import type { CompileResult, CompilerOptions, CompilerFormat, RawOutput, RunIdentity, SolverSettings, SolveResult, SourceDocument } from "../src/toolchain/contract.ts";
import { compilerArguments, solverArguments } from "../src/toolchain/commands.ts";
import { observedBackend, readSolutions, solveOutcome } from "../src/toolchain/protocol.ts";
import { collectCompilation } from "./compiler.ts";
import { runProcess } from "./process.ts";

export interface ToolchainInstallation {
  readonly sourceRoot: string;
  readonly compilerJar: string;
  readonly solverJar: string;
  readonly java?: string;
}

export interface RunOptions {
  readonly compiler?: CompilerOptions;
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
  readonly maxOutputBytes?: number;
  readonly onOutput?: (event: RawOutput & { readonly identity: RunIdentity }) => void;
}

// [impl->req~native-source-identity~1]
function snapshot(source: SourceDocument): { identity: RunIdentity; source: SourceDocument } {
  if (!source.documentId || !Number.isSafeInteger(source.revision) || source.revision < 0) {
    throw new TypeError("Document identity and a nonnegative source revision are required");
  }
  const files = Object.freeze({ ...source.files });
  for (const [name, contents] of Object.entries(files)) {
    if (!name.endsWith(".cfr") || name.includes("\\") || name.includes(":" ) || name.includes("\0") ||
        name.startsWith("/") || name.split("/").some((part) => part === "" || part === "." || part === "..") ||
        typeof contents !== "string") {
      throw new TypeError("Source files must have relative .cfr paths and text contents");
    }
  }
  if (!Object.hasOwn(files, source.entry)) throw new TypeError("Entry is not present in the source bundle");
  if (source.importBase) {
    const url = new URL(source.importBase);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new TypeError("Import base must be a public HTTP(S) URL without credentials");
  }
  const digest = createHash("sha256").update(JSON.stringify({ entry: source.entry,
    importBase: source.importBase ?? null, files: Object.entries(files).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0) })).digest("hex");
  return { identity: Object.freeze({ runId: randomUUID(), documentId: source.documentId, revision: source.revision,
    sourceDigest: digest, toolchainRevision: TOOLCHAIN.revision }), source: Object.freeze({ ...source, files }) };
}

async function withWorkspace<T>(source: SourceDocument, action: (entry: string, root: string) => Promise<T>): Promise<T> {
  const root = await mkdtemp(path.join(tmpdir(), "clafer-run-"));
  try {
    for (const [name, text] of Object.entries(source.files)) {
      const target = path.join(root, name);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, text, { flag: "wx" });
    }
    return await action(path.join(root, source.entry), root);
  } finally { await rm(root, { recursive: true, force: true }); }
}

export function installationFromRoot(root: string): ToolchainInstallation {
  return { sourceRoot: path.resolve(root), compilerJar: path.resolve(root, "frontend/target/clafer-frontend-0.6.2-jar-with-dependencies.jar"),
    solverJar: path.resolve(root, "solver/target/clafersg-0.6.2-jar-with-dependencies.jar") };
}

export class ClaferToolchain {
  readonly installation: Readonly<ToolchainInstallation>;
  private verification: Promise<{ compiler: string; solver: string }> | undefined;

  constructor(installation: ToolchainInstallation) {
    this.installation = Object.freeze({ ...installation });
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
    const versions = await Promise.all([this.installation.compilerJar, this.installation.solverJar].map(async jar => {
      await access(jar);
      const result = await runProcess(this.installation.java ?? "java", ["-jar", jar, "--version"], { cwd: tmpdir(), timeoutMs: 10_000 });
      if (result.end !== "exited" || result.code !== 0 || !/\bv0\.6\.2(?:\.|\s|$)/.test(result.stdout)) {
        throw new Error(`Expected Clafer ${TOOLCHAIN.version}: ${result.stderr || result.stdout || result.error || result.end}`);
      }
      return result.stdout.trim();
    }));
    return { compiler: versions[0]!, solver: versions[1]! };
  }

  // [impl->req~native-source-identity~1]
  async compile(source: SourceDocument, format: CompilerFormat = "json", options: RunOptions = {}): Promise<CompileResult> {
    const captured = snapshot(source);
    const requested = Object.freeze({ ...options.compiler });
    compilerArguments(source.entry, ".", format, source.importBase, requested);
    await this.verifyInstallation();
    return withWorkspace(captured.source, async (_entry, root) => {
      const process = await runProcess(this.installation.java ?? "java",
        ["-jar", this.installation.compilerJar, ...compilerArguments(captured.source.entry, root, format, captured.source.importBase, requested)],
        { ...options, cwd: root, onOutput: event => options.onOutput?.({ ...event, identity: captured.identity }) });
      return { identity: captured.identity, format, requested, process,
        ...await collectCompilation(captured.source, format, process, root, options.signal) };
    });
  }

  // [impl->req~native-source-identity~1]
  // [impl->req~native-results~1]
  // [impl->req~native-outcomes~1]
  async solve(source: SourceDocument, settings: SolverSettings, options: RunOptions = {}): Promise<SolveResult> {
    const captured = snapshot(source);
    const requested = Object.freeze({ ...settings });
    // Validate before allocating a workspace or starting a process.
    solverArguments(source.entry, ".", requested, source.importBase);
    await this.verifyInstallation();
    const process = await withWorkspace(captured.source, (entry, root) => runProcess(this.installation.java ?? "java",
      ["--enable-native-access=ALL-UNNAMED", "-jar", this.installation.solverJar,
        ...solverArguments(entry, root, requested, captured.source.importBase)],
      { ...options, cwd: root, onOutput: event => options.onOutput?.({ ...event, identity: captured.identity }) }));
    const { records, malformed } = readSolutions(process.stdout);
    return { identity: captured.identity, requested, process, records,
      observedBackend: observedBackend(requested.backend, process.stdout, process.stderr),
      outcome: solveOutcome(process, records.length, requested.limit, malformed) };
  }
}
