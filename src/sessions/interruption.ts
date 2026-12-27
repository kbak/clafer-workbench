import type { SearchInterruption, SessionSearchOutcome } from "./contract.ts";
import type { CommandReply } from "./protocol.ts";

// [impl->req~search-limits~1]
export function searchInterruption(reply: CommandReply, outcome: SessionSearchOutcome | null, stage: SearchInterruption["stage"]): SearchInterruption | null {
  if (reply.end === "timed-out") return { kind: "command-timeout", stage };
  if (reply.end === "cancelled" || reply.end === "killed" || reply.end === "output-limit") return { kind: reply.end, stage };
  if (outcome !== "inconclusive") return null;
  // Match the native diagnostic itself, not JSON values or incidental wording in its advice.
  const lines = [...reply.stderr.split(/\r?\n/), ...reply.stdout.split(/\r?\n/).filter(line => !line.trimStart().startsWith("{"))];
  for (const line of lines) {
    const diagnostic = /^(?:clafersg: |Exception in thread "main" [\w.$]+: )?(Z3 (?:search is inconclusive: .*|encoding (?:deadline|timeout).*?))\r?$/.exec(line)?.[1];
    if (!diagnostic) continue;
    const reason = diagnostic.replace(/^Z3 search is inconclusive: /, "");
    if (/^(?:Z3 encoding (?:deadline|timeout)|encoding timeout reached)/.test(reason)) return { kind: "encoding-timeout", stage, diagnostic };
    if (/^(?:UNKNOWN: )?timeout(?:\b|$)/i.test(reason) || /^UNKNOWN: .*\((?:default optimization )?solver-check timeout=\d+ ms\)/.test(reason)) return { kind: "solver-timeout", stage, diagnostic };
    return { kind: "solver-unknown", stage, diagnostic };
  }
  return null;
}

// [impl->req~search-limits~1]
export function interruptionSummary(value: SearchInterruption | null | undefined): string | null {
  if (!value) return null;
  if (value.stage === "shutdown") {
    if (value.kind === "killed" || value.kind === "cancelled") return `${value.kind === "killed" ? "Killed" : "Cancelled"} while closing the solver; the search keeps its reported outcome`;
    return `${value.kind === "command-timeout" ? "Service command deadline" : "Output limit"} reached while closing the solver; the search keeps its reported outcome. Ask the service operator to adjust that limit`;
  }
  const when = value.stage === "imports" ? "capturing imports" : value.stage === "startup" ? "loading the model / first search" : "searching";
  switch (value.kind) {
    case "encoding-timeout": return "Z3 encoding time limit reached; increase Encoding time limit in Settings or reduce scope, then start a new run";
    case "solver-timeout": return "Z3 solver-check time limit reached; increase Time per solver check in Settings, then start a new run";
    case "solver-unknown": return "Z3 could not decide this search; inspect its diagnostic in Run details and Output";
    case "command-timeout": return `Service command deadline reached while ${when}; reduce scope or ask the service operator to adjust that deadline`;
    case "output-limit": return `Output limit reached while ${when}; retained results are incomplete`;
    case "cancelled": return `Cancelled while ${when}`;
    case "killed": return `Killed while ${when}`;
  }
}
