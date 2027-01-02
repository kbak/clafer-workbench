import type { DeclarationMetadata } from "../sessions/contract.ts";

export const TOOLCHAIN = Object.freeze({
  version: "0.7.0",
  repository: "https://github.com/gsdlab/clafer-java.git",
  revision: "feeb224b371fcd199b1791c174dae1e0bed1418b",
  languageRevision: "60b3d3c91e8d25b046baa2913628b4959fa9155e",
});

export type Backend = "auto" | "choco" | "alloy" | "z3";
export type Tool = "ide" | "configure" | "optimize";
export type CompilerFormat = "json" | "alloy" | "html" | "clafer" | "core" | "graph" | "cvlgraph";

export interface SourceDocument {
  readonly documentId: string;
  readonly revision: number;
  readonly entry: string;
  /** A snapshot of the entry and local companion files, keyed by relative path. */
  readonly files: Readonly<Record<string, string>>;
  /** Original public URL, used by the native importer for relative URL imports. */
  readonly importBase?: string;
}

export interface LoadedSource {
  readonly title: string;
  readonly entry: string;
  readonly files: Readonly<Record<string, string>>;
  readonly importBase?: string;
}

export interface CapturedSource {
  /** Original bundle path or URL. */
  readonly id: string;
  /** Relative path used by the native compiler for this captured source. */
  readonly path: string;
  /** Original text evaluated by the native importer, with its final newline normalization. */
  readonly text: string;
}
export interface SourceClosure {
  readonly inputDigest: string;
  readonly digest: string;
  readonly entry: string;
  readonly files: readonly CapturedSource[];
}

export interface RunIdentity {
  readonly runId: string;
  readonly documentId: string;
  readonly revision: number;
  /** Digest of the supplied file bundle and import base, not remote import contents. */
  readonly sourceDigest: string;
  readonly toolchainRevision: string;
}

export interface SolverSettings {
  readonly backend: Backend;
  readonly tool: Tool;
  readonly scope?: number;
  readonly maxInt?: number;
  readonly minInt?: number;
  readonly traceLength?: number;
  readonly scopeStrategy?: "none" | "simple";
  readonly limit: number;
  readonly solverTimeoutMs?: number;
  readonly encodingTimeoutMs?: number;
}

export interface RawOutput {
  readonly sequence: number;
  readonly stream: "stdout" | "stderr";
  readonly text: string;
}

export type ProcessEnd = "exited" | "cancelled" | "timed-out" | "output-limit" | "spawn-error" | "consumer-error";
export interface ProcessResult {
  readonly end: ProcessEnd;
  readonly code: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly error?: string;
}

export interface CompilerOptions {
  readonly scopeStrategy?: "none" | "simple";
}
export interface CompilerArtifact {
  readonly name: string;
  readonly label: string;
  readonly mediaType: string;
  readonly text: string;
}
export interface CompilerDiagnostic {
  readonly severity: "error" | "warning";
  readonly message: string;
  /** Original supplied bundle path or URL; never a guessed declaration location. */
  readonly file?: string;
  readonly line?: number;
  readonly column?: number;
}
export interface CompileResult {
  readonly identity: RunIdentity;
  readonly format: CompilerFormat;
  readonly process: ProcessResult;
  readonly artifact: string | null;
  readonly requested: Readonly<CompilerOptions>;
  readonly artifacts: readonly CompilerArtifact[];
  readonly diagnostics: readonly CompilerDiagnostic[];
  readonly diagnosticArtifact?: CompilerArtifact;
  readonly preview?: string;
  readonly previewError?: string;
}

export interface CompileAllResult {
  readonly identity: RunIdentity;
  readonly requested: Readonly<CompilerOptions>;
  readonly closure: SourceClosure | null;
  readonly imports: ProcessResult;
  readonly outputs: readonly CompileResult[];
  readonly status: "complete" | "partial" | "failed" | "cancelled";
}

export interface LoadedModel {
  readonly identity: RunIdentity;
  readonly closure: SourceClosure | null;
  readonly imports: ProcessResult;
  readonly declarations: DeclarationMetadata | null;
  readonly status: "loaded" | "failed" | "cancelled";
  readonly message: string | null;
}

/** Raw JSON is authoritative: parsing into JS numbers would round large integers. */
export interface SolutionRecord {
  readonly kind: "instance" | "trace";
  readonly json: string;
}

export type SolveOutcome =
  | { readonly kind: "limited"; readonly count: number }
  | { readonly kind: "exhausted"; readonly count: number }
  | { readonly kind: "infeasible-within-bounds" }
  | { readonly kind: "inconclusive"; readonly phase: "encoding" | "solving" | "unknown" }
  | { readonly kind: "cancelled" | "timed-out" | "output-limit" | "tool-error" | "protocol-error" };

export interface SolveResult {
  /** Captured from the same import closure as these records. */
  readonly declarations?: DeclarationMetadata;
  readonly closure?: SourceClosure;
  readonly identity: RunIdentity;
  readonly requested: Readonly<SolverSettings>;
  readonly observedBackend: Exclude<Backend, "auto"> | null;
  readonly records: readonly SolutionRecord[];
  readonly outcome: SolveOutcome;
  readonly process: ProcessResult;
}
