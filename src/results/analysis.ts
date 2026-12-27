import type { RunView } from "../workspace/workspace.ts";
import type { SolutionRecord } from "../toolchain/contract.ts";
import { ResultDataset } from "./store.ts";

export interface ImportedBatch {
  readonly name: string;
  readonly records: readonly SolutionRecord[];
  readonly provenance: "unknown";
}
export function analysisContext(run: RunView) {
  const result = run.result?.kind === "solve" || (run.result?.kind === "load-model" && run.result.value.status === "loaded") ? run.result.value : null;
  const identity = result?.identity ?? run.session?.snapshot?.generation.identity;
  const closure = result?.closure ?? run.session?.closure;
  const declarations = result?.declarations ?? run.session?.snapshot?.generation.declarations;
  return identity && closure && declarations ? { identity, closure, declarations } : null;
}
export function analysisRecords(run: RunView): readonly SolutionRecord[] {
  const native = run.result?.kind === "solve" ? run.result.value.records : run.session?.records.map(item => item.record) ?? [];
  return run.imported?.length ? [...native, ...run.imported.flatMap(batch => batch.records)] : native;
}
export function analysisDataset(run: RunView): ResultDataset | null {
  const context = analysisContext(run);
  return context ? new ResultDataset({ identity: context.identity, closureDigest: context.closure.digest }, context.declarations) : null;
}

export function importedOrigin(run: RunView, ordinal: number): ImportedBatch | null {
  let offset = run.result?.kind === "solve" ? run.result.value.records.length : run.session?.records.length ?? 0;
  for (const batch of run.imported ?? []) { if (ordinal > offset && ordinal <= offset + batch.records.length) return batch; offset += batch.records.length; }
  return null;
}
export function canAppendData(run: RunView | undefined): boolean {
  return !!run && run.ticket.tool === "optimize" && !["running", "stopping", "superseded"].includes(run.status) &&
    (!run.session || run.session.snapshot?.state === "closed") && !!analysisContext(run);
}
