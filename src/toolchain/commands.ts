import type { Backend, CompilerOptions, CompilerFormat, SolverSettings, Tool } from "./contract.ts";

// [impl->req~native-commands~1]
export const BACKENDS = Object.freeze({
  choco: Object.freeze({ temporal: false, optimize: true, maxInt: 127, unboundedIntegers: false }),
  alloy: Object.freeze({ temporal: true, optimize: false, maxInt: 31, unboundedIntegers: false }),
  z3: Object.freeze({ temporal: true, optimize: true, maxInt: null, unboundedIntegers: true }),
});

export function defaults(tool: Tool, backend: Backend): Readonly<SolverSettings> {
  return Object.freeze({ tool, backend, scope: tool === "optimize" ? 25 : 1,
    limit: tool === "configure" ? 10 : 1,
    ...(backend === "choco" || backend === "alloy" ? { maxInt: BACKENDS[backend].maxInt } : tool === "optimize" && backend === "auto" ? { maxInt: 127 } : {}),
  });
}

function integer(name: string, value: number, minimum: number): void {
  if (!Number.isSafeInteger(value) || value < minimum || value > 2147483647) {
    throw new RangeError(`${name} must be an integer from ${minimum} to 2147483647`);
  }
}

// [impl->req~compiler-artifacts~1]
export function compilerArguments(entry: string, root: string, format: CompilerFormat,
  importBase?: string, options: CompilerOptions = {}): string[] {
  if (!["json", "alloy", "html", "clafer", "core", "graph", "cvlgraph"].includes(format)) {
    throw new TypeError("Unsupported compiler format");
  }
  if (Object.keys(options).some(key => key !== "scopeStrategy") ||
    (options.scopeStrategy !== undefined && !["none", "simple"].includes(options.scopeStrategy))) {
    throw new TypeError("Unsupported compiler options");
  }
  const representation = format === "core" ? ["--core", "--record-provenance"]
    : format === "html" ? ["--self-contained", "--add-comments"]
    : format === "alloy" ? ["--keep-unused", "--alloy-mapping"] : [];
  return ["--mode", format === "core" ? "clafer" : format, "--console-output", "--no-stats", "--meta-data",
    ...representation, ...(options.scopeStrategy ? ["--ss", options.scopeStrategy] : []), "--import-root", root,
    "--public-imports", ...(importBase ? ["--import-base", importBase] : []), entry];
}

export function solverArguments(entry: string, root: string, settings: SolverSettings,
  importBase?: string, temporal?: boolean): string[] {
  if (!["auto", "choco", "alloy", "z3"].includes(settings.backend)) throw new TypeError("Unknown backend");
  if (!["ide", "configure", "optimize"].includes(settings.tool)) throw new TypeError("Unknown tool");
  integer("Instance limit", settings.limit, 1);
  if (settings.backend === "alloy" && settings.tool === "optimize") throw new TypeError("Alloy does not optimize");
  if (settings.backend === "z3" && (settings.maxInt !== undefined || settings.minInt !== undefined)) {
    throw new TypeError("The Z3 workspace has no integer-bound controls");
  }
  if (settings.tool === "optimize" && settings.traceLength !== undefined) throw new TypeError("The optimization workspace supports static models only");
  if (settings.backend === "choco" && settings.traceLength !== undefined) throw new TypeError("Choco does not produce traces");
  if (settings.tool === "configure" && settings.traceLength !== undefined && settings.traceLength !== 1) {
    throw new TypeError("Temporal configuration uses trace length 1");
  }
  const args = ["--backend", settings.backend, "--file", entry, "--json", "-n", String(settings.limit),
    "--import-root", root, "--public-imports"];
  if (importBase) args.push("--import-base", importBase);
  if (settings.tool === "optimize") args.push("--moo");
  const values: readonly [string, number | undefined, number][] = [
    ["scope", settings.scope, settings.backend === "z3" ? 0 : 1], ["maxint", settings.maxInt, 0],
    ["minint", settings.minInt, -2147483648],
    // [impl->req~configuration-batches~1]
    ["tl", settings.tool === "configure" ? (settings.backend === "choco" || temporal === false ? undefined : 1) : settings.traceLength, 1],
  ];
  for (const [name, value, minimum] of values) {
    if (value !== undefined) { integer(name, value, minimum); args.push(`--${name}`, String(value)); }
  }
  if (settings.minInt !== undefined && settings.maxInt !== undefined && settings.minInt > settings.maxInt) {
    throw new RangeError("Minimum integer exceeds maximum integer");
  }
  if (settings.scopeStrategy !== undefined) {
    if (!["none", "simple"].includes(settings.scopeStrategy)) throw new TypeError("Unsupported scope strategy");
    args.push("--ss", settings.scopeStrategy);
  }
  for (const [name, value] of [["timeout", settings.solverTimeoutMs], ["z3-encoding-timeout", settings.encodingTimeoutMs]] as const) {
    if (value === undefined) continue;
    if (settings.backend !== "z3") throw new TypeError("Solver timeouts require explicit Z3; use the process deadline for any backend");
    integer(name, value, 1); args.push(`--${name}`, String(value));
  }
  return args;
}

// [impl->req~session-source~1]
export function replArguments(entry: string, root: string, settings: SolverSettings, temporal?: boolean): string[] {
  const args = solverArguments(entry, root, settings, undefined, temporal);
  // The UI batch size remains a request setting; the REPL enumerates one command at a time.
  const limit = args.indexOf("-n");
  args.splice(limit, 2);
  args.push("--repl");
  return args;
}
