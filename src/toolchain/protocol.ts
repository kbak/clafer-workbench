import type { Backend, ProcessResult, SolutionRecord, SolveOutcome } from "./contract.ts";

// [impl->req~native-results~1]
export function readSolutions(stdout: string): { records: SolutionRecord[]; malformed: boolean } {
  const records: SolutionRecord[] = [];
  let malformed = false;
  for (const line of stdout.split(/\r?\n/)) {
    const json = line.trim();
    if (!json.startsWith("{")) continue;
    try {
      // Parsed values are used only for envelope shape. The returned data is always the original text.
      const value: unknown = JSON.parse(json);
      if (typeof value !== "object" || value === null) { malformed = true; continue; }
      if ("states" in value && Array.isArray(value.states) && value.states.length > 0 &&
          value.states.every(state => typeof state === "object" && state !== null && Array.isArray(state.elements)) &&
          "loop" in value && Number.isSafeInteger(value.loop)) records.push({ kind: "trace", json });
      else if ("elements" in value && Array.isArray(value.elements)) records.push({ kind: "instance", json });
      else malformed = true;
    } catch { malformed = true; }
  }
  return { records, malformed };
}

// [impl->req~native-outcomes~1]
export function solveOutcome(result: ProcessResult, count: number, limit: number, malformed: boolean): SolveOutcome {
  if (result.end === "cancelled" || result.end === "timed-out" || result.end === "output-limit") return { kind: result.end };
  if (result.end !== "exited") return { kind: "tool-error" };
  const text = result.stdout.split(/\r?\n/).filter(line => !line.trimStart().startsWith("{")).join("\n") + "\n" + result.stderr;
  if (result.code !== 0 && /^(?:clafersg: |Exception in thread "main" [\w.$]+: )?(?:Z3 search is inconclusive:|Z3 encoding (?:deadline|timeout))/im.test(text)) {
    const encoding = /^(?:clafersg: |Exception in thread "main" [\w.$]+: )?(?:Z3 encoding (?:deadline|timeout)|Z3 search is inconclusive: encoding timeout reached)/im.test(text);
    return { kind: "inconclusive", phase: encoding ? "encoding" : /UNKNOWN|timeout/i.test(text) ? "solving" : "unknown" };
  }
  if (result.code !== 0 || result.signal !== null) return { kind: "tool-error" };
  if (malformed) return { kind: "protocol-error" };
  const summaries = [...result.stdout.matchAll(/^Generated (?:all )?(\d+) (?:Pareto-optimal |optimal )?(?:instance|trace)\(s\) within the scopes?[^\r\n]*$/gm)];
  const summary = summaries.at(-1);
  if (!summary || Number(summary[1]) !== count) return { kind: "protocol-error" };
  // A capped native search does not look for the next solution, even when this happened to be the last one.
  if (count >= limit) return { kind: "limited", count };
  return count === 0 ? { kind: "infeasible-within-bounds" } : { kind: "exhausted", count };
}

export function observedBackend(requested: Backend, stdout: string, stderr: string): Exclude<Backend, "auto"> | null {
  const text = stdout + "\n" + stderr;
  if (/^(?:clafersg: )?Falling back to Z3|^(?:Solving|Instantiating|Optimizing) with Z3/m.test(text)) return "z3";
  if (/^Solving with Alloy/m.test(text)) return "alloy";
  if (/^Solving with Choco/m.test(text)) return "choco";
  return requested === "auto" ? null : requested;
}
