import { compareExact } from "./exact.ts";
import { MatrixModel, valueText } from "./matrix.ts";
import type { MatrixRow } from "./matrix.ts";
import type { ResultValue, ResultVariant } from "./store.ts";

export type AnalysisChange = "selection" | "hover" | "data";
export type ComparisonKind = "common" | "different" | "unresolved";
export interface ComparisonRow { readonly row: MatrixRow; readonly kind: ComparisonKind }

const compareText = (a: string, b: string): number => a === b ? 0 : a < b ? -1 : 1;
function compareValues(a: ResultValue, b: ResultValue): number {
  if (a.kind !== b.kind) return compareText(a.kind, b.kind);
  if (a.kind === "number" && b.kind === "number") return compareText(a.type, b.type) || compareExact(a.exact, b.exact);
  if (a.kind === "bitvector" && b.kind === "bitvector") return a.width - b.width || compareText(a.unsigned, b.unsigned);
  return compareText(valueText(a), valueText(b));
}
function values(model: MatrixModel, row: MatrixRow, variant: ResultVariant): ResultValue[] {
  return model.cell(row, variant).nodes.map(node => node.value).sort(compareValues);
}
// [impl->req~analysis-selection~1]
export function compareRow(model: MatrixModel, row: MatrixRow, variants: readonly ResultVariant[]): ComparisonKind {
  if (!variants.length) return "unresolved";
  const size = model.cell(row, variants[0]!).nodes.length;
  let required: { value: ResultValue; count: number }[] = [], uncertain = false;
  // A common multiset must contain every known value with the greatest observed
  // multiplicity. Unknown cells may fill remaining slots but cannot erase a
  // contradiction between any two other selected records.
  for (const variant of variants) {
    const observed = values(model, row, variant);
    if (observed.length !== size) return "different";
    const known: { value: ResultValue; count: number }[] = [];
    for (const value of observed) {
      if (value.kind === "unavailable") { uncertain = true; continue; }
      const previous = known.at(-1);
      if (previous && compareValues(previous.value, value) === 0) previous.count++;
      else known.push({ value, count: 1 });
    }
    const merged: typeof required = [];
    let i = 0, j = 0, total = 0;
    while (i < required.length || j < known.length) {
      const left = required[i], right = known[j];
      const order = left && right ? compareValues(left.value, right.value) : left ? -1 : 1;
      const entry = order < 0 ? required[i++]! : order > 0 ? known[j++]! : { value: required[i++]!.value, count: Math.max(left!.count, known[j++]!.count) };
      merged.push(entry); total += entry.count;
      if (total > size) return "different";
    }
    required = merged;
  }
  return uncertain ? "unresolved" : "common";
}

/** Selection addresses retained identities, independently of filters, sorting and removal. */
// [impl->req~analysis-selection~1]
export class AnalysisSelection {
  readonly matrix: MatrixModel;
  readonly #ids = new Set<string>();
  readonly #listeners = new Set<(change: AnalysisChange) => void>();
  #hovered: string | null = null;
  #revision = 0;
  get revision(): number { return this.#revision; }
  get size(): number { return this.#ids.size; }
  constructor(matrix: MatrixModel) { this.matrix = matrix; }
  subscribe(listener: (change: AnalysisChange) => void): () => void { this.#listeners.add(listener); return () => { this.#listeners.delete(listener); }; }
  private emit(change: AnalysisChange): void { if (change === "selection") this.#revision++; for (const listener of this.#listeners) listener(change); }
  refresh(): void { this.emit("data"); }
  private known(id: string): void { if (!this.matrix.dataset.variant(id)) throw new Error("Unknown analysis variant"); }
  has(id: string): boolean { return this.#ids.has(id); }
  selected(): readonly ResultVariant[] { return this.matrix.dataset.records.filter(v => this.#ids.has(v.id)); }
  set(id: string, selected: boolean): void {
    this.known(id); if (this.has(id) === selected) return;
    if (selected) this.#ids.add(id); else this.#ids.delete(id); this.emit("selection");
  }
  selectMatching(): void { for (const variant of this.matrix.snapshot().matching) this.#ids.add(variant.id); this.emit("selection"); }
  clear(): void { this.#ids.clear(); this.emit("selection"); }
  get hovered(): string | null { return this.#hovered; }
  hover(id: string | null): void { if (id !== null) this.known(id); if (id !== this.#hovered) { this.#hovered = id; this.emit("hover"); } }
  membership(): { matching: ReadonlySet<string>; working: ReadonlySet<string> } {
    return { matching: new Set(this.matrix.snapshot().matching.map(v => v.id)), working: new Set(this.matrix.dataset.working().map(v => v.id)) };
  }
  exportSelected(): string { const records = this.selected(); return records.map(v => v.record.json).join("\n") + (records.length ? "\n" : ""); }
  comparison(): readonly ComparisonRow[] {
    this.matrix.sync(); const selected = this.selected();
    return this.matrix.comparisonRows().map(row => ({ row, kind: compareRow(this.matrix, row, selected) }));
  }
}
