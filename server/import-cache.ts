import type { SourceClosure } from "../src/toolchain/contract.ts";

/** Bounded, tab-scoped captures avoid uploading remote source text again on each Run. */
// [impl->req~source-imports~1]
export class ImportCache {
  private readonly entries = new Map<string, { closure: SourceClosure; bytes: number }>();
  private bytes = 0;
  private readonly maxBytes: number;
  private readonly maxEntries: number;
  constructor(maxBytes = 128 * 1024 * 1024, maxEntries = 64) { this.maxBytes = maxBytes; this.maxEntries = maxEntries; }
  private key(session: string, ref: Pick<SourceClosure, "inputDigest" | "digest">): string {
    return `${session}:${ref.inputDigest}:${ref.digest}`;
  }
  put(session: string, closure: SourceClosure): void {
    const key = this.key(session, closure);
    const bytes = closure.files.reduce((total, file) => total + Buffer.byteLength(file.text) + Buffer.byteLength(file.id) + Buffer.byteLength(file.path) + 128, 512);
    const old = this.entries.get(key);
    if (old) { this.bytes -= old.bytes; this.entries.delete(key); }
    if (bytes > this.maxBytes) return;
    while (this.entries.size && (this.bytes + bytes > this.maxBytes || this.entries.size >= this.maxEntries)) {
      const oldest = this.entries.keys().next().value!;
      this.bytes -= this.entries.get(oldest)!.bytes; this.entries.delete(oldest);
    }
    this.entries.set(key, { closure, bytes }); this.bytes += bytes;
  }
  get(session: string, reference: Pick<SourceClosure, "inputDigest" | "digest">): SourceClosure | undefined {
    const key = this.key(session, reference), found = this.entries.get(key);
    if (!found) return;
    this.entries.delete(key); this.entries.set(key, found);
    return found.closure;
  }
}
