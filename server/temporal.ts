import type { NativeSession, NativeSessionReply } from "./native-session.ts";
import type { ResolvedBackend, SessionAction, SessionSearchOutcome } from "../src/sessions/contract.ts";
import type { SolutionRecord } from "../src/toolchain/contract.ts";
import { readSolutions } from "../src/toolchain/protocol.ts";
import { sessionSolutions } from "../src/sessions/protocol.ts";
import { array, integer, losslessJson, object } from "../src/results/json.ts";

// [impl->req~temporal-controls~1]
export function initialTraceLength(session: NativeSession, backend: ResolvedBackend, startup: NativeSessionReply): number | null | undefined {
  if (backend === "choco") return undefined;
  if (backend === "alloy" && session.declarations.alloyTemporal === false) return undefined;
  // Alloy can lower final-only temporal syntax to a static relation model.
  // Its actual result/exhaustion protocol takes precedence over frontend classification.
  const parsed = readSolutions(startup.stdout);
  if (!parsed.malformed && ((parsed.records.length > 0 && parsed.records.every(record => record.kind === "instance")) || (backend === "alloy" && /^No more instances found[.!]/m.test(startup.stdout + "\n" + startup.stderr)))) return undefined;
  if (session.declarations.temporal !== true && !(backend === "alloy" && session.declarations.alloyTemporal === true) && !(backend === "z3" && session.requested.tool !== "configure" && session.requested.traceLength !== undefined)) return undefined;
  return session.requested.tool === "configure" ? (session.declarations.temporal === true ? 1 : null) : session.requested.traceLength ?? session.declarations.traceLength ?? null;
}
export async function changeTraceLength(session: NativeSession, backend: ResolvedBackend, value: number): Promise<NativeSessionReply> {
  const reply = await session.command(`tl ${value}`);
  const acknowledgement = backend === "alloy" ? /^The maximum trace length is ([0-9]+)\.$/m : /^Maximum trace length = ([0-9]+)$/m;
  if (reply.end !== "ready" || Number(acknowledgement.exec(reply.stdout)?.[1]) !== value) throw new Error("Trace length was not acknowledged; inspect Output and set it again before continuing");
  return reply;
}
export function traceShape(record: SolutionRecord): { states: number; loop: number } | null {
  if (record.kind !== "trace") return null;
  const data = object(losslessJson(record.json)), states = array(data.states).length, loop = integer(data.loop);
  if (!states || loop < 0 || loop >= states) throw new Error("Invalid native trace state/loop metadata");
  return { states, loop };
}
export function temporalSolutions(reply: NativeSessionReply, prior: number, action: SessionAction["kind"]): { records: SolutionRecord[]; outcome: SessionSearchOutcome } {
  const parsed = sessionSolutions(reply, prior);
  if (reply.end !== "ready" || reply.stderr.trim() || readSolutions(reply.stdout).malformed || parsed.records.length || parsed.outcome !== "protocol-error") return parsed;
  const lines = reply.stdout.split(/\r?\n/);
  if (action === "fork" && lines.some(line => /^No other trace has the states of the last trace before state [0-9]+\.$/.test(line) || line === "No trace differs at the requested state with that prefix.")) return { records: [], outcome: "no-fork-alternative" };
  if (action === "next-configuration" && lines.some(line => ["No solution has another configuration.", "No other configuration within the scopes."].includes(line))) return { records: [], outcome: "no-other-configuration" };
  return parsed;
}
