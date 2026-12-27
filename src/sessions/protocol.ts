import { readSolutions } from "../toolchain/protocol.ts";
import type { EffectiveBounds, ResolvedBackend, SessionAction, SessionSearchOutcome } from "./contract.ts";
import type { SolutionRecord } from "../toolchain/contract.ts";

export interface CommandReply { readonly end: string; readonly stdout: string; readonly stderr: string }

// [impl->req~session-controls~1]
export function sessionBackend(reply: CommandReply): ResolvedBackend | null {
  if (reply.end !== "ready") return null;
  const prompt = /(?:^|\n)(Choco|Alloy|Z3)>\s*$/.exec(reply.stdout);
  return prompt ? prompt[1]!.toLowerCase() as ResolvedBackend : null;
}
function integer(name: string, value: unknown, min = 0, max = 2147483647): asserts value is number {
  if (!Number.isSafeInteger(value) || (value as number) < min || (value as number) > max) throw new Error(`${name} must be an integer from ${min} to ${max}`);
}
export function sessionAction(value: unknown): SessionAction {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("A session action is required");
  const action = value as Record<string, unknown>;
  const keys: Record<string, string[]> = { optimize: [], "clafer-model": [], check: ["line"], fork: ["state", "ordinal", "boundsRevision"], "next-configuration": ["ordinal", "boundsRevision"], "trace-length": ["value"], next: ["count"], bounds: [], "default-scope": ["value"], "increment-global": ["delta"],
    "named-scope": ["uid", "value"], "increment-scope": ["uid", "delta"], "max-int": ["value"], stop: [], quit: [], kill: [] };
  if (typeof action.kind !== "string" || !Object.hasOwn(keys, action.kind)) throw new Error("Unknown session action");
  const fields = keys[action.kind]!;
  if (Object.keys(action).length !== fields.length + 1 || fields.some(key => !Object.hasOwn(action, key))) throw new Error("Unexpected session action fields");
  if (action.kind === "check" && action.line !== null) integer("Assertion line", action.line, -2147483648);
  if ("state" in action) integer("Fork state", action.state);
  if ("ordinal" in action) integer("Trace ordinal", action.ordinal, 1);
  if ("boundsRevision" in action) integer("Bounds revision", action.boundsRevision);
  if (action.kind === "trace-length") integer("Trace length", action.value, 1);
  if ("count" in action) integer("Batch size", action.count, 1);
  if ("value" in action) integer("Value", action.value);
  if ("delta" in action) integer("Increment", action.delta, -2147483648);
  if ("uid" in action && (typeof action.uid !== "string" || !action.uid || /[\s\0]/u.test(action.uid) || action.uid.length > 1024)) throw new Error("Choose one exact compiler UID");
  return Object.freeze({ ...action, ...(action.kind === "check" && typeof action.line === "number" && action.line <= 0 ? { line: null } : {}) }) as SessionAction;
}

// [impl->req~session-controls~1]
export function scopeCommand(action: SessionAction, backend: ResolvedBackend, bounds: EffectiveBounds): string {
  const minimum = backend === "choco" ? 1 : 0;
  if (action.kind === "default-scope") { integer("Default scope", action.value, minimum); return `S ${action.value}`; }
  if (action.kind === "increment-global") {
    integer("Resulting default scope", bounds.defaultScope + action.delta, backend === "choco" ? 1 : -2147483648);
    if (backend === "alloy") for (const value of Object.values(bounds.named)) integer("Resulting scope", value + action.delta, -2147483648);
    return `I ${action.delta}`;
  }
  if (action.kind === "named-scope" || action.kind === "increment-scope") {
    if (!Object.hasOwn(bounds.named, action.uid)) throw new Error("This UID is not in the loaded model");
    if (action.kind === "named-scope") return `s ${action.uid} ${action.value}`;
    integer("Resulting scope", bounds.named[action.uid]! + action.delta, backend === "choco" ? 0 : -2147483648);
    return `i ${action.uid} ${action.delta}`;
  }
  if (action.kind === "max-int") {
    if (backend === "z3") throw new Error("The Z3 workspace has no integer-bound control");
    integer("Maximum integer", action.value, backend === "alloy" ? 7 : 0, backend === "alloy" ? 536870911 : 2147483647);
    return `m ${action.value}`;
  }
  throw new Error("This action does not change solver bounds");
}

// [impl->req~session-controls~1]
export function effectiveBounds(backend: ResolvedBackend, scopes: string, options: string, savedScopes?: string): EffectiveBounds {
  const named: Record<string, number> = Object.create(null);
  let defaultScope: number | undefined;
  for (const line of scopes.split(/\r?\n/)) {
    const global = /^Global scope = (\d+)$/.exec(line);
    if (global) { if (defaultScope !== undefined) throw new Error("Repeated default scope in native output"); defaultScope = Number(global[1]); }
    const entry = backend === "z3" ? /^([^\s]+) = (\d+)$/.exec(line) : /^  (.+) scope = (\d+)$/.exec(line);
    if (entry) {
      if (Object.hasOwn(named, entry[1]!)) throw new Error("Repeated native scope UID");
      integer("Native named scope", Number(entry[2])); named[entry[1]!] = Number(entry[2]);
    }
  }
  if (backend === "z3") {
    const saved: unknown = JSON.parse(savedScopes ?? "null");
    if (!Array.isArray(saved)) throw new Error("Native saved scopes were not reported");
    const globals = saved.filter(entry => entry && typeof entry === "object" && entry.lpqName === "");
    if (globals.length !== 1) throw new Error("Native Z3 default scope was not reported");
    defaultScope = globals[0].scope;
  }
  integer("Native default scope", defaultScope, backend === "z3" ? 0 : 1);
  let integers: EffectiveBounds["integers"] = null;
  if (backend === "choco") {
    const found = /^ 'm'axInt\s+(-?\d+)$/m.exec(options);
    if (!found) throw new Error("Native maximum integer was not reported");
    integer("Native maximum integer", Number(found[1]), -2147483648);
    integers = { max: Number(found[1]), min: null, bitwidth: null };
  } else if (backend === "alloy") {
    const found = /^Integer range = (-?\d+)\.\.(-?\d+) \(bitwidth = (\d+)\)/.exec(options);
    if (!found) throw new Error("Native Alloy integer range was not reported");
    const bitwidth = Number(found[3]); integer("Native bitwidth", bitwidth, 4, 30);
    const min = Number(found[1]), max = Number(found[2]);
    if (min !== -(2 ** (bitwidth - 1)) || max !== 2 ** (bitwidth - 1) - 1) throw new Error("Inconsistent native Alloy integer range");
    integers = { min, max, bitwidth };
  }
  return Object.freeze({ defaultScope, named: Object.freeze(named), integers: integers ? Object.freeze(integers) : null });
}

// [impl->req~session-controls~1]
export function sessionSolutions(reply: CommandReply, prior: number): { records: SolutionRecord[]; outcome: SessionSearchOutcome } {
  const { records, malformed } = readSolutions(reply.stdout);
  const text = reply.stdout.split(/\r?\n/).filter(line => !line.trimStart().startsWith("{")).join("\n") + "\n" + reply.stderr;
  if (["cancelled", "timed-out", "output-limit", "killed"].includes(reply.end)) return { records, outcome: reply.end as SessionSearchOutcome };
  if (/^(?:clafersg: |Exception in thread "main" [\w.$]+: )?(?:Z3 search is inconclusive:|Z3 encoding (?:deadline|timeout))/m.test(text)) return { records, outcome: "inconclusive" };
  if (reply.end !== "ready") return { records, outcome: reply.end === "protocol-error" ? "protocol-error" : "tool-error" };
  if (malformed) return { records, outcome: "protocol-error" };
  if (records.length) return { records, outcome: "instances" };
  if (/^No more (?:instances|traces) found[.!]|^No (?:instances|traces) found\.\r?$|^The model is unsatisfiable; no near-miss could be constructed from this core:$|^The model is unsatisfiable within the scopes(?: and the maximum trace length)?\./m.test(text)) {
    return { records, outcome: prior ? "exhausted" : "infeasible-within-bounds" };
  }
  return { records, outcome: "protocol-error" };
}
