import { initialTraceLength } from "./temporal.ts";
import type { EffectiveBounds, ResolvedBackend } from "../src/sessions/contract.ts";
import type { CompilerOptions, SolverSettings } from "../src/toolchain/contract.ts";
import { effectiveBounds, sessionBackend, sessionSolutions } from "../src/sessions/protocol.ts";
import { matchScopes } from "../src/sessions/scope-transfer.ts";
import type { NativeSession, NativeSessionReply } from "./native-session.ts";

/** The caller serializes access and records only acknowledged runtime mutations. */
export interface SessionTransferSeed {
  readonly session: NativeSession;
  readonly startup: NativeSessionReply;
  readonly bounds: EffectiveBounds;
  readonly runtimeMaxInt: number | null;
}

export async function inspectSessionBounds(session: NativeSession, backend: ResolvedBackend, traceLength?: number | null): Promise<EffectiveBounds> {
  if (traceLength === undefined) traceLength = initialTraceLength(session, backend, await session.started);
  const scopes = await session.command("scope");
  if (scopes.end !== "ready") throw new Error(`Scope inspection ${scopes.end}`);
  const extra = await session.command(backend === "choco" ? "O" : backend === "alloy" ? "c" : "saveScopes");
  if (extra.end !== "ready") throw new Error(`Bounds inspection ${extra.end}`);
  return { ...effectiveBounds(backend, scopes.stdout, extra.stdout, backend === "z3" ? await session.savedScopes() : undefined), ...(traceLength === undefined ? {} : { traceLength }) };
}

/** Auto's integer-range fallback has a different domain from explicit Z3. */
function profile(session: NativeSession, reply: NativeSessionReply): string | null {
  const backend = sessionBackend(reply);
  return backend === "z3" ? (session.z3Domain ?? (/^clafersg: Falling back to Z3 for these integer bounds\.$/m.test(reply.stderr) ? "choco-range" : "source")) : backend;
}

// [impl->req~session-scope-transfer~1]
export function transferOptions(seed: SessionTransferSeed): { retainedZ3Domain?: "source" | "choco-range" } {
  return sessionBackend(seed.startup) === "z3" ? { retainedZ3Domain: profile(seed.session, seed.startup) as "source" | "choco-range" } : {};
}

// [impl->req~session-scope-transfer~1]
export function transferSettings(seed: SessionTransferSeed, compiler: CompilerOptions, limit: number): SolverSettings {
  const backend = sessionBackend(seed.startup);
  if (seed.startup.identity.runId !== seed.session.identity.runId) throw new Error("The startup acknowledgement belongs to another session");
  if (!backend || !seed.session.ready) throw new Error("The previous session must be ready to prepare a reload");
  if (seed.bounds.traceLength === null) throw new Error("Set an acknowledged trace bound before reloading this temporal session");
  const original = seed.session.requested;
  // Preserve Auto's fallback policy if it carried Choco integer semantics. For the
  // ordinary dispatch paths, selecting the observed backend retains that backend.
  const selection = profile(seed.session, seed.startup) === "choco-range" || (backend === "z3" && (original.minInt !== undefined || original.maxInt !== undefined)) ? original.backend : backend;
  const settings: SolverSettings = { ...original, backend: selection,
    ...(seed.bounds.traceLength === undefined ? {} : { traceLength: seed.bounds.traceLength }),
    scope: selection === "auto" ? Math.max(1, seed.bounds.defaultScope) : seed.bounds.defaultScope, limit,
    ...(compiler.scopeStrategy !== undefined ? { scopeStrategy: compiler.scopeStrategy } : {}) };
  if (backend === "alloy") {
    if (!seed.bounds.integers) throw new Error("Alloy integer bounds are unavailable");
    return { ...settings, maxInt: seed.bounds.integers.max, minInt: seed.bounds.integers.min! };
  }
  if (backend === "choco" && seed.runtimeMaxInt !== null) {
    const max = seed.runtimeMaxInt;
    if (!Number.isSafeInteger(max) || max < 0 || max > 2147483647 || seed.bounds.integers?.max !== max) throw new Error("The retained integer request has no matching native acknowledgement");
    return { ...settings, maxInt: max, minInt: -(max + 1) };
  }
  return settings;
}

// [impl->req~session-scope-transfer~1]
export async function restoreTransferredSession(seed: SessionTransferSeed, candidate: NativeSession) {
  if (candidate === seed.session || !seed.session.alive || seed.session.source.documentId !== candidate.source.documentId) throw new Error("Reload requires a separate candidate for the same document");
  const expected = transferSettings(seed, candidate.requested, candidate.requested.limit);
  if (Object.keys({ ...expected, ...candidate.requested }).some(key => expected[key as keyof SolverSettings] !== candidate.requested[key as keyof SolverSettings])) throw new Error("The candidate was not started with the retained settings");
  const startup = await candidate.started, backend = sessionBackend(startup);
  if (!backend || profile(candidate, startup) !== profile(seed.session, seed.startup)) throw new Error("The replacement could not retain the loaded backend policy; the previous session is unchanged");
  const initial = await inspectSessionBounds(candidate, backend);
  const mapping = matchScopes(backend, seed.session.declarations, seed.bounds, candidate.declarations, initial);
  // Alloy loadScopes raises unlisted abstract scopes from their children. Native
  // reload instead merges every declaration, so include all mapped declarations
  // at their newly inferred bounds before applying the retained maxima.
  const known = new Set(candidate.declarations.declarations.map(d => d.uid));
  const named = Object.fromEntries([
    ...(backend === "alloy" ? Object.entries(initial.named).filter(([uid]) => known.has(uid)) : []),
    ...mapping.matched.map(m => [m.current.uid, m.requested] as const),
  ]);
  const restored = await candidate.restoreScopes(backend, named, seed.bounds.defaultScope);
  const acknowledgement = backend === "alloy" ? /^Scopes loaded from the `\.cfr-scope` file\.$/m : /^Reloaded\.?\r?$/m;
  if (restored.end !== "ready" || !acknowledgement.test(restored.stdout)) throw new Error(`Native scope restoration failed (${restored.end}); see Output`);
  // Auto fallback startup may need a positive CLI scope even when the old Z3
  // session has a zero runtime default. Apply it through the loaded backend.
  if (backend === "z3" && candidate.requested.scope !== seed.bounds.defaultScope) {
    const changed = await candidate.command(`S ${seed.bounds.defaultScope}`);
    if (changed.end !== "ready") throw new Error(`Default-scope restoration ${changed.end}`);
  }
  const bounds = await inspectSessionBounds(candidate, backend);
  if (seed.bounds.traceLength !== undefined && bounds.traceLength !== seed.bounds.traceLength) throw new Error("Native reload did not retain the trace bound");
  if (bounds.defaultScope !== seed.bounds.defaultScope) throw new Error("Native reload did not retain the default scope");
  const adjustments = Object.entries(named).filter(([uid, requested]) => bounds.named[uid] !== requested)
    .map(([uid, requested]) => ({ uid, requested, effective: bounds.named[uid] ?? null }));
  const integerChange = JSON.stringify(seed.bounds.integers) === JSON.stringify(bounds.integers) ? null :
    { previous: seed.bounds.integers, effective: bounds.integers };
  if (!candidate.ready || !seed.session.ready) throw new Error("A restored session is no longer ready");
  return { backend, bounds, mapping, adjustments, integerChange };
}

// [impl->req~session-reload~1]
export async function prepareTransferredSession(seed: SessionTransferSeed, candidate: NativeSession) {
  const restored = await restoreTransferredSession(seed, candidate);
  const first = await candidate.command("n"), result = sessionSolutions(first, 0);
  if (first.end !== "ready" || !candidate.ready || !seed.session.ready || !["instances", "infeasible-within-bounds", "inconclusive"].includes(result.outcome)) throw new Error(`Replacement search ${result.outcome}; see Output`);
  return { ...restored, first, ...result };
}
