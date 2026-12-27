import type { EffectiveBounds, RuntimeModelReport } from "../src/sessions/contract.ts";
import type { NativeSessionReply } from "./native-session.ts";

// [impl->req~runtime-model~1]
export function runtimeModelReport(reply: NativeSessionReply, requestId: string, bounds: EffectiveBounds | null, boundsRevision: number): RuntimeModelReport {
  const header = /^Integer range = (-?[0-9]+)\.\.(-?[0-9]+) \(bitwidth = ([0-9]+)\)\r?\nGlobal scope  = ([0-9]+)\r?\n\r?\n/.exec(reply.stdout);
  let outcome: RuntimeModelReport["outcome"] = "complete", message: string | null = null;
  if (["cancelled", "timed-out", "output-limit", "killed"].includes(reply.end)) outcome = reply.end as RuntimeModelReport["outcome"];
  else if (reply.end !== "ready" || reply.stderr.trim()) outcome = "tool-error";
  else if (!header || !/\r?\nAlloy> $/.test(reply.stdout)) outcome = "protocol-error";
  else if (bounds && (Number(header[4]) !== bounds.defaultScope || (bounds.integers &&
    ((bounds.integers.min !== null && Number(header[1]) !== bounds.integers.min) || Number(header[2]) !== bounds.integers.max ||
    (bounds.integers.bitwidth !== null && Number(header[3]) !== bounds.integers.bitwidth))))) {
    outcome = "protocol-error"; message = "The native report disagrees with the captured effective bounds.";
  }
  if (outcome !== "complete") message ??= `Clafer Model report ${outcome}; captured text is retained. Inspect Output.`;
  return { requestId, boundsRevision, bounds, stdout: reply.stdout, stderr: reply.stderr, outcome, message };
}
