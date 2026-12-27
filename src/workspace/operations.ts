import type { SolutionViewRequest, SolutionViews } from "../results/views.ts";
import type { LoadedModel, LoadedSource, CompileAllResult, SourceClosure, CompileResult, CompilerOptions, CompilerFormat, RawOutput, RunIdentity, SolverSettings, SolveResult, SourceDocument, Tool } from "../toolchain/contract.ts";
import type { Operation, OperationResult } from "./workspace.ts";
import { Workspace } from "./workspace.ts";

/** Implemented by the native adapter; an HTTP client can preserve the same correlation contract. */
export interface AnalysisClient {
  loadModel?(source: SourceDocument, options: ClientOptions): Promise<LoadedModel>;
  solutionViews?(request: SolutionViewRequest, options: ClientOptions): Promise<SolutionViews>;
  loadSourceUrl?(url: string, options: ClientOptions): Promise<LoadedSource>;
  compileAll?(source: SourceDocument, options: ClientOptions): Promise<CompileAllResult>;
  compile(source: SourceDocument, format: CompilerFormat, options: ClientOptions): Promise<CompileResult>;
  solve(source: SourceDocument, settings: SolverSettings, options: ClientOptions): Promise<SolveResult>;
}
export interface ClientOptions {
  readonly tool?: Tool;
  readonly imports?: SourceClosure;
  readonly compiler?: CompilerOptions;
  readonly signal: AbortSignal;
  readonly onOutput: (event: RawOutput & { readonly identity: RunIdentity }) => void;
}

// [impl->req~workspace-operations~1]
export async function executeOperation(workspace: Workspace, client: AnalysisClient, operation: Operation): Promise<boolean> {
  if (operation.kind === "session") throw new Error("Use the persistent solver client for session operations");
  if (!workspace.claimOperation(operation)) return false;
  const options: ClientOptions = { tool: operation.ticket.tool, signal: operation.signal,
    onOutput: event => { workspace.appendOutput(operation.ticket, event); }, ...(operation.imports ? { imports: operation.imports } : {}) };
  try {
    if (operation.kind === "compile-all" && !client.compileAll) throw new Error("This analysis service does not support complete compilation");
    if (operation.kind === "load-model" && !client.loadModel) throw new Error("Model-only loading is unavailable");
    const result: OperationResult = operation.kind === "load-model"
      ? { kind: "load-model", value: await client.loadModel!(operation.source, options) }
      : operation.kind === "compile-all"
      ? { kind: "compile-all", value: await client.compileAll!(operation.source, { ...options, compiler: operation.compiler }) }
      : operation.kind === "compile"
      ? { kind: "compile", value: await client.compile(operation.source, operation.format, { ...options, compiler: operation.compiler }) }
      : { kind: "solve", value: await client.solve(operation.source, operation.settings, options) };
    const accepted = workspace.complete(operation.ticket, result);
    if (!accepted) workspace.fail(operation.ticket, "The response does not match this operation's source or settings");
    return accepted;
  } catch (error) {
    return workspace.fail(operation.ticket, error instanceof Error ? error.message : String(error));
  }
}
