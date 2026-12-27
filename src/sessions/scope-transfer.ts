import type { Declaration, DeclarationMetadata, EffectiveBounds, ResolvedBackend } from "./contract.ts";

export interface ScopeMatch {
  readonly previous: Declaration;
  readonly current: Declaration;
  readonly retained: number;
  readonly inferred: number;
  readonly requested: number;
}
export interface ScopeOmission {
  readonly uid: string;
  readonly declaration: Declaration | null;
  readonly reason: "unmapped-native-scope" | "removed-or-changed-kind" | "ambiguous-path" | "unavailable-new-bound";
}
export interface ScopeTransfer {
  readonly matched: readonly ScopeMatch[];
  readonly omitted: readonly ScopeOmission[];
  readonly added: readonly Declaration[];
}
function key(d: Declaration): string { return JSON.stringify([d.abstract, d.path]); }
function index(metadata: DeclarationMetadata): Map<string, Declaration[]> {
  if (metadata.error !== null) throw new Error(`Declaration paths unavailable: ${metadata.error}`);
  const result = new Map<string, Declaration[]>(), uids = new Set<string>();
  for (const d of metadata.declarations) {
    if (uids.has(d.uid)) throw new Error("Repeated declaration UID");
    uids.add(d.uid); const k = key(d), group = result.get(k) ?? [];
    group.push(d); result.set(k, group);
  }
  return result;
}

// [impl->req~session-scope-transfer~1]
export function matchScopes(backend: ResolvedBackend, previous: DeclarationMetadata, before: EffectiveBounds,
  current: DeclarationMetadata, after: EffectiveBounds): ScopeTransfer {
  const oldPaths = index(previous), newPaths = index(current), oldUids = new Map(previous.declarations.map(d => [d.uid, d]));
  const matched: ScopeMatch[] = [], omitted: ScopeOmission[] = [];
  const used = new Set<string>();
  for (const [uid, retained] of Object.entries(before.named)) {
    const declaration = oldUids.get(uid) ?? null;
    if (!declaration) { omitted.push({ uid, declaration, reason: "unmapped-native-scope" }); continue; }
    const candidates = newPaths.get(key(declaration)) ?? [];
    const target = candidates[0];
    const reason = candidates.length > 1 || oldPaths.get(key(declaration))!.length > 1 ? "ambiguous-path" :
      !target ? "removed-or-changed-kind" : !Object.hasOwn(after.named, target.uid) ? "unavailable-new-bound" : null;
    if (reason) { omitted.push({ uid, declaration, reason }); continue; }
    const inferred = after.named[target!.uid]!;
    matched.push({ previous: declaration, current: target!, retained, inferred, requested: backend === "alloy" ? Math.max(retained, inferred) : retained });
    used.add(target!.uid);
  }
  return { matched, omitted, added: current.declarations.filter(d => Object.hasOwn(after.named, d.uid) && !used.has(d.uid)) };
}
