import type { CompileResult, CompilerOptions, CompilerFormat, RawOutput, RunIdentity, SolverSettings, SolveResult, SourceDocument } from "../toolchain/contract.ts";
import type { Operation, OperationResult } from "./workspace.ts";
import { Workspace } from "./workspace.ts";

/** Implemented by the native adapter; an HTTP client can preserve the same correlation contract. */
export interface AnalysisClient {
  compile(source: SourceDocument, format: CompilerFormat, options: ClientOptions): Promise<CompileResult>;
  solve(source: SourceDocument, settings: SolverSettings, options: ClientOptions): Promise<SolveResult>;
}
export interface ClientOptions {
  readonly compiler?: CompilerOptions;
  readonly signal: AbortSignal;
  readonly onOutput: (event: RawOutput & { readonly identity: RunIdentity }) => void;
}

// [impl->req~workspace-operations~1]
export async function executeOperation(workspace: Workspace, client: AnalysisClient, operation: Operation): Promise<boolean> {
  if (!workspace.claimOperation(operation)) return false;
  const options: ClientOptions = { signal: operation.signal,
    onOutput: event => { workspace.appendOutput(operation.ticket, event); } };
  try {
    const result: OperationResult = operation.kind === "compile"
      ? { kind: "compile", value: await client.compile(operation.source, operation.format, { ...options, compiler: operation.compiler }) }
      : { kind: "solve", value: await client.solve(operation.source, operation.settings, options) };
    const accepted = workspace.complete(operation.ticket, result);
    if (!accepted) workspace.fail(operation.ticket, "The response does not match this operation's source or settings");
    return accepted;
  } catch (error) {
    return workspace.fail(operation.ticket, error instanceof Error ? error.message : String(error));
  }
}
