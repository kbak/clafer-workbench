import type { AssertionCheck, AssertionDeclaration, AssertionStatus, EffectiveBounds, ResolvedBackend } from "../src/sessions/contract.ts";
import type { SolutionRecord } from "../src/toolchain/contract.ts";
import type { NativeSessionReply } from "./native-session.ts";
import { readSolutions } from "../src/toolchain/protocol.ts";
import { traceShape } from "./temporal.ts";

export function selectedAssertions(catalogue: readonly AssertionDeclaration[], backend: ResolvedBackend, line: number | null): readonly AssertionDeclaration[] {
  return catalogue.filter(a => line === null || (backend === "z3" ? a.modelLine === line : a.line <= line && line <= a.endLine));
}

// [impl->req~assertion-checks~1]
export function assertionCheck(reply: NativeSessionReply, context: {
  requestId: string; backend: ResolvedBackend; temporal: boolean; catalogue: readonly AssertionDeclaration[] | undefined;
  line: number | null; bounds: EffectiveBounds | null; boundsRevision: number;
  validateWitness?: (record: SolutionRecord) => void;
  priorRecords: number; feasibility: AssertionCheck["feasibility"];
}): { check: AssertionCheck; records: SolutionRecord[] } {
  const { backend, catalogue, line } = context;
  const selected = catalogue === undefined ? [] : selectedAssertions(catalogue, backend, line);
  const results = selected.map(declaration => ({ declaration, status: "unreported" as AssertionStatus, witnessOrdinal: null as number | null }));
  const records: SolutionRecord[] = [];
  let rest = reply.stdout.replace(/\r\n/g, "\n").trimStart(), failure: string | null = catalogue === undefined ? "Assertion metadata is unavailable; inspect the native check in Output." : null;
  let vacuous = false;
  function consume(text: string): boolean {
    const expected = text.replace(/\r\n/g, "\n");
    if (!rest.startsWith(expected)) return false;
    rest = rest.slice(expected.length).trimStart(); return true;
  }
  const warning = /^Warning: Model has no trace within the scopes and maximum trace length(?: \(tl=[0-9]+\))?; assertions hold vacuously\. Increase --tl or the scopes, or check the model for contradictions\.\n/.exec(rest);
  if (catalogue !== undefined && warning) { vacuous = true; consume(warning[0]); }
  if (!failure) for (const result of results) {
    const a = result.declaration;
    const position = `${a.file ? a.file + ":" : ""}${a.line}:${a.column}`;
    const headers: [AssertionStatus, string][] = backend === "z3" ? [
      ["no-counterexample", `${position}: Assertion holds within the scopes${!context.temporal ? "." : " and maximum trace length."}\n`],
      ["counterexample", `${position}: Assertion has a counterexample.\n`],
      ["undefined", `${position}: Assertion is undefined in an admissible ${!context.temporal ? "instance" : "trace"}.\n`],
    ] : [["no-counterexample", `No counterexample: ${a.nativeLabel}\n`], ["counterexample", `Counterexample of: ${a.nativeLabel}\n`]];
    const found = headers.find(([, header]) => consume(header));
    if (!found) { failure = "The native check did not report every selected assertion in the captured catalogue."; break; }
    result.status = found[0];
    if (result.status !== "no-counterexample") {
      const newline = rest.indexOf("\n"), json = newline < 0 ? rest : rest.slice(0, newline);
      const parsed = readSolutions(json);
      if (parsed.malformed || parsed.records.length !== 1) { failure = "An assertion witness was missing or malformed; inspect Output."; break; }
      try { traceShape(parsed.records[0]!); context.validateWitness?.(parsed.records[0]!); }
      catch { failure = "The assertion witness is incompatible with the captured model or trace metadata; inspect Output."; break; }
      records.push(parsed.records[0]!); result.witnessOrdinal = context.priorRecords + records.length;
      consume(json + (newline < 0 ? "" : "\n"));
    }
  }
  if (!failure && backend !== "z3") {
    const failed = results.filter(r => r.status === "counterexample").length;
    const summary = selected.length === 0 ? line === null ? "The model has no assertions.\n" : `The model has no assertion on line ${line}.\n`
      : `${selected.length} assertion(s) checked within the scopes${!context.temporal ? "" : " and the maximum trace length"}: ${failed} with a counterexample.\n`;
    if (!consume(summary)) failure = "The native assertion summary did not confirm the selected results.";
  }
  const prompt = `${backend === "choco" ? "Choco" : backend === "alloy" ? "Alloy" : "Z3"}>`;
  if (!failure && rest.trim() !== prompt) failure = "Unexpected output followed the assertion results; inspect Output.";
  let feasibility = records.length ? "feasible" as const : vacuous ? "infeasible" as const : context.feasibility;
  if (vacuous && (records.length || context.feasibility === "feasible")) { failure = "The native check reported contradictory feasibility evidence."; feasibility = "unknown"; }
  let outcome: AssertionCheck["outcome"] = failure ? "protocol-error" : results.length ? "complete" : "no-assertions";
  if (["cancelled", "timed-out", "output-limit", "killed"].includes(reply.end)) outcome = reply.end as AssertionCheck["outcome"];
  else if (/^(?:clafersg: |Exception in thread "main" [\w.$]+: )?(?:Z3 search is inconclusive:|Z3 encoding (?:deadline|timeout))/m.test(reply.stderr + "\n" + rest)) outcome = "inconclusive";
  else if (reply.end !== "ready" || reply.stderr.trim()) outcome = "tool-error";
  const message = outcome === "complete" || outcome === "no-assertions" ? null : outcome === "protocol-error" ? failure
    : `Assertion check ${outcome}; completed reports and witnesses are retained. Inspect Output.`;
  return { records, check: { requestId: context.requestId, line, selection: backend === "z3" ? "combined-model-start" : "file-local-spans",
    boundsRevision: context.boundsRevision, bounds: context.bounds, outcome, feasibility, message, results } };
}
