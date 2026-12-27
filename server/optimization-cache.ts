import { createHash } from "node:crypto";
import type { DeclarationMetadata, EffectiveBounds, ResolvedBackend } from "../src/sessions/contract.ts";
import type { RunIdentity, RawOutput, SolutionRecord, SourceClosure, SourceDocument, SolverSettings } from "../src/toolchain/contract.ts";
import { TOOLCHAIN } from "../src/toolchain/contract.ts";
import { ResultDataset } from "../src/results/store.ts";

export interface CacheInput {
  readonly source: SourceDocument;
  readonly closure: SourceClosure;
  readonly settings: SolverSettings;
  readonly declarations: DeclarationMetadata;
}
export interface CachedFront {
  readonly identity: RunIdentity;
  readonly completedAt: number;
  readonly backend: ResolvedBackend;
  readonly bounds: EffectiveBounds;
  readonly declarations: DeclarationMetadata;
  readonly outcome: "exhausted" | "infeasible-within-bounds";
  readonly records: readonly SolutionRecord[];
  readonly output: readonly RawOutput[];
}
function canonical(value: unknown): string {
  if (!value || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  return `{${Object.keys(value).filter(k => (value as Record<string, unknown>)[k] !== undefined).sort().map(k => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`).join(",")}}`;
}
// [impl->req~optimization-cache~1]
export function optimizationCacheKey(input: CacheInput): string {
  const { documentId: _document, revision: _revision, ...source } = input.source;
  return createHash("sha256").update(canonical({ version: 1, toolchain: TOOLCHAIN, source, closure: input.closure, settings: input.settings, declarations: input.declarations })).digest("hex");
}
interface Entry { readonly value: CachedFront; readonly bytes: number; readonly expires: number }
// [impl->req~optimization-cache~1]
export class OptimizationCache {
  private readonly entries = new Map<string, Entry>();
  private readonly maxEntries: number;
  private readonly maxBytes: number;
  private readonly entryBytes: number;
  private readonly ttlMs: number;
  private readonly now: () => number;
  private bytes = 0;
  constructor(options: { maxEntries?: number; maxBytes?: number; entryBytes?: number; ttlMs?: number; now?: () => number } = {}) {
    this.maxEntries = options.maxEntries ?? 16; this.maxBytes = options.maxBytes ?? 128 * 1024 * 1024;
    this.entryBytes = options.entryBytes ?? 64 * 1024 * 1024; this.ttlMs = options.ttlMs ?? 30 * 60_000; this.now = options.now ?? Date.now;
    for (const value of [this.maxEntries, this.maxBytes, this.entryBytes, this.ttlMs]) if (!Number.isSafeInteger(value) || value < 1) throw new Error("Invalid optimization-cache limit");
  }
  private drop(key: string): void { const entry = this.entries.get(key); if (entry) { this.bytes -= entry.bytes; this.entries.delete(key); } }
  private expire(): void { for (const [key, entry] of this.entries) if (entry.expires <= this.now()) this.drop(key); }
  private key(owner: string, input: CacheInput): string { return canonical([owner, optimizationCacheKey(input)]); }
  get(owner: string, input: CacheInput): CachedFront | null {
    this.expire(); const key = this.key(owner, input), entry = this.entries.get(key);
    if (!entry) return null;
    this.entries.delete(key); this.entries.set(key, entry);
    return structuredClone(entry.value);
  }
  put(owner: string, input: CacheInput, value: CachedFront): "stored" | "too-large" {
    if (input.settings.tool !== "optimize" || value.identity.sourceDigest !== input.closure.inputDigest || value.identity.toolchainRevision !== TOOLCHAIN.revision ||
      !["choco", "z3"].includes(value.backend) || (input.settings.backend !== "auto" && input.settings.backend !== value.backend) ||
      !["exhausted", "infeasible-within-bounds"].includes(value.outcome) || value.declarations.temporal !== false || !value.declarations.objectives ||
      (value.outcome === "infeasible-within-bounds" ? value.records.length !== 0 : value.records.length === 0)) throw new Error("Only a verified complete static optimization can enter the cache");
    const association = { identity: value.identity, closureDigest: input.closure.digest };
    new ResultDataset(association, value.declarations).append(association, value.records);
    const bytes = Buffer.byteLength(JSON.stringify(value)), key = this.key(owner, input);
    if (bytes > Math.min(this.entryBytes, this.maxBytes)) return "too-large";
    this.expire(); this.drop(key);
    while (this.entries.size >= this.maxEntries || this.bytes + bytes > this.maxBytes) this.drop(this.entries.keys().next().value!);
    this.entries.set(key, { value: structuredClone(value), bytes, expires: this.now() + this.ttlMs }); this.bytes += bytes;
    return "stored";
  }
  clear(): void { this.entries.clear(); this.bytes = 0; }
}
