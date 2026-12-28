import { parseExactBound } from "./range-bound.ts";
import type { ObjectiveRange } from "./objective-model.ts";
import { ObjectiveModel } from "./objective-model.ts";
import type { ObjectiveDeclaration } from "../sessions/contract.ts";
import { compareExact, decimal } from "./exact.ts";
import type { ExactNumber } from "./exact.ts";
import type { ResultDeclaration } from "./schema.ts";
import type { ResultDataset, ResultNode, ResultValue, ResultVariant } from "./store.ts";
import type { ExportMembership } from "./saved-run.ts";
import type { AnalysisSelection } from "./selection.ts";
import type { SolutionRecord } from "../toolchain/contract.ts";

export type Choice = "any" | "require" | "exclude";
export type SortDirection = "original" | "ascending" | "descending";
type Numeric = { readonly exact: ExactNumber } | { readonly infinity: -1 | 1 };
export interface MatrixRow {
  readonly key: string;
  readonly path: readonly string[];
  readonly names: readonly string[];
  readonly declaration: ResultDeclaration;
  readonly recursive: boolean;
  readonly numeric: boolean;
  readonly valued: boolean;
  readonly quality: boolean;
}
export interface RowFilter { readonly choice: Choice; readonly pattern: string; readonly min: string; readonly max: string }
interface ActiveFilter extends RowFilter { readonly expressions: readonly RegExp[]; readonly lower: Numeric | null; readonly upper: Numeric | null }
export interface MatrixCell { readonly text: string; readonly nodes: readonly ResultNode[]; readonly stateAvailable: boolean; readonly numeric: Numeric | null }
export interface FilterTransfer {
  readonly retained: readonly string[];
  readonly omitted: readonly { path: string; reason: string }[];
}
export interface MatrixSnapshot {
  readonly rows: readonly MatrixRow[];
  readonly variants: readonly ResultVariant[];
  readonly matching: readonly ResultVariant[];
  readonly uniform: ReadonlySet<string>;
  readonly working: number;
  readonly retained: number;
  readonly totalRows: number;
  readonly missingStates: number;
  readonly rowPage: number;
  readonly page: number;
}
const emptyFilter: RowFilter = Object.freeze({ choice: "any", pattern: "", min: "", max: "" });
export const MATRIX_COLUMNS = 100, MATRIX_ROWS = 80;

function numeric(value: ResultValue): Numeric | null {
  if (value.kind === "number") return { exact: value.exact };
  if (value.kind === "bitvector") return { exact: decimal(value.unsigned) };
  if (value.kind === "double-special" && value.text !== "NaN") return { infinity: value.text === "Infinity" ? 1 : -1 };
  return null;
}
function compare(a: Numeric, b: Numeric): number {
  if ("infinity" in a) return "infinity" in b ? a.infinity - b.infinity : a.infinity;
  if ("infinity" in b) return -b.infinity;
  return compareExact(a.exact, b.exact);
}
function bound(text: string): Numeric | null {
  text = text.trim();
  if (!text) return null;
  if (text === "Infinity" || text === "+Infinity") return { infinity: 1 };
  if (text === "-Infinity") return { infinity: -1 };
  const exact = parseExactBound(text);
  return exact ? { exact } : null;
}
export function valueText(value: ResultValue): string {
  switch (value.kind) {
    case "presence": return "yes";
    case "unavailable": return "(value unavailable)";
    case "reference": return value.target;
    case "bitvector": return value.unsigned;
    default: return value.text;
  }
}

// [impl->req~matrix-rows~1]
// [impl->req~matrix-filters~1]
export class MatrixModel {
  readonly dataset: ResultDataset;
  readonly objectives: ObjectiveModel;
  #objectiveRevision = 0;
  #variantRange: ObjectiveRange & { lower: ExactNumber | null; upper: ExactNumber | null } = { min: "", max: "", lower: null, upper: null };
  readonly #rows = new Map<string, MatrixRow>();
  readonly #structural = new Set<string>();
  readonly #children = new Map<string | null, MatrixRow[]>();
  readonly #collapsed = new Set<string>();
  readonly #filters = new Map<string, ActiveFilter>();
  #seen = 0;
  #revision = 0;
  #query = "";
  #qualities = true;
  #distinct = false;
  #state = 0;
  #sort: { key: string; direction: Exclude<SortDirection, "original"> } | null = null;
  #page = 0;
  #rowPage = 0;
  constructor(dataset: ResultDataset, goals: readonly ObjectiveDeclaration[] = []) {
    this.dataset = dataset; this.objectives = new ObjectiveModel(dataset, goals);
    const visit = (path: readonly string[]): void => {
      const row = this.#addRow(path);
      if (!row.recursive) for (const child of dataset.schema.children(row.declaration.uid)) visit([...path, child.uid]);
    };
    for (const root of dataset.schema.children(null)) visit([root.uid]);
    this.sync();
  }
  #addRow(path: readonly string[], structural = true): MatrixRow {
    const key = JSON.stringify(path), existing = this.#rows.get(key);
    if (existing) {
      if (structural) this.#structural.add(key);
      return existing;
    }
    const declarations = this.dataset.schema.project(path), declaration = declarations.at(-1)!;
    const reference = this.dataset.schema.reference(declaration.uid);
    const row: MatrixRow = Object.freeze({ key, path: Object.freeze([...path]), names: Object.freeze(declarations.map(d => d.path.at(-1)!)), declaration,
      recursive: path.slice(0, -1).includes(declaration.uid), numeric: /^(?:int|integer|decimal|real|double|bv[1-9][0-9]*)$/u.test(reference?.primitive ?? ""),
      valued: reference !== null, quality: this.dataset.qualityAttributes.includes(declaration.uid) && !declaration.uid.includes("total_") });
    if (path.length > 1) this.#addRow(path.slice(0, -1), structural);
    const parent = path.length > 1 ? JSON.stringify(path.slice(0, -1)) : null;
    const siblings = this.#children.get(parent) ?? []; siblings.push(row);
    const order = this.dataset.schema.children(path.length > 1 ? path.at(-2)! : null).map(d => d.uid);
    siblings.sort((a, b) => order.indexOf(a.declaration.uid) - order.indexOf(b.declaration.uid));
    this.#children.set(parent, siblings); this.#rows.set(key, row);
    if (structural) this.#structural.add(key);
    if (row.recursive) this.#collapsed.add(key);
    return row;
  }
  /** Add observed recursive paths as well as declaration-only rows; never flatten trace states. */
  sync(): boolean {
    if (this.#seen === this.dataset.records.length) return false;
    for (const variant of this.dataset.records.slice(this.#seen)) for (const state of variant.states) for (const node of state.nodes) this.#addRow(node.projectionPath);
    this.#seen = this.dataset.records.length; this.#revision++; return true;
  }
  get revision(): number { return this.#revision + this.objectives.revision; }
  get query(): string { return this.#query; }
  get qualities(): boolean { return this.#qualities; }
  get distinct(): boolean { return this.#distinct; }
  get state(): number { return this.#state; }
  get temporal(): boolean { return this.dataset.records.some(v => v.record.kind === "trace"); }
  get stateCount(): number { return this.dataset.records.reduce((n, v) => Math.max(n, v.states.length), 1); }
  get hasQualities(): boolean { return [...this.#rows.values()].some(r => r.quality); }
  row(key: string): MatrixRow { const row = this.#rows.get(key); if (!row) throw new Error("Unknown matrix row"); return row; }
  rows(): readonly MatrixRow[] { return Object.freeze([...this.#rows.values()]); }
  comparisonRows(): readonly MatrixRow[] { return Object.freeze([...this.#rows.values()].filter(row => this.#structural.has(row.key))); }
  hasChildren(row: MatrixRow): boolean { return this.dataset.schema.children(row.declaration.uid).length > 0; }
  expanded(row: MatrixRow): boolean { return !this.#collapsed.has(row.key) && !!this.#children.get(row.key)?.length; }
  toggle(row: MatrixRow): void {
    this.row(row.key);
    if (!this.hasChildren(row)) return;
    if (this.expanded(row)) this.#collapsed.add(row.key);
    else {
      for (const child of this.dataset.schema.children(row.declaration.uid)) this.#addRow([...row.path, child.uid], false);
      this.#collapsed.delete(row.key);
    }
    this.#revision++;
  }
  expandAll(): void { this.#collapsed.clear(); this.#revision++; }
  collapseAll(): void { for (const row of this.#rows.values()) if (this.hasChildren(row)) this.#collapsed.add(row.key); this.#rowPage = 0; this.#revision++; }
  search(text: string): void { this.#query = text; this.#rowPage = 0; this.#revision++; }
  showQualities(value: boolean): void { this.#qualities = value; this.#rowPage = 0; this.#revision++; }
  showDistinct(value: boolean): void { this.#distinct = value; this.#revision++; }
  selectState(state: number): void {
    if (!Number.isSafeInteger(state) || state < 0 || state >= this.stateCount) throw new Error("Unknown trace state");
    this.#state = state; this.#page = 0; this.#revision++;
  }
  filter(key: string): RowFilter { const f = this.#filters.get(key); return f ? Object.freeze({ choice: f.choice, pattern: f.pattern, min: f.min, max: f.max }) : emptyFilter; }
  activeFilters(): readonly { row: MatrixRow; filter: RowFilter }[] { return [...this.#filters.keys()].map(key => ({ row: this.row(key), filter: this.filter(key) })); }
  setFilter(key: string, changes: Partial<RowFilter>): void {
    const row = this.row(key), next = { ...this.filter(key), ...changes };
    if (!["any", "require", "exclude"].includes(next.choice)) throw new Error("Invalid feature choice");
    next.min = next.min.trim(); next.max = next.max.trim();
    if (!row.numeric && (next.min || next.max)) throw new Error("This row has no single numeric range");
    if (!row.valued && next.pattern.trim()) throw new Error("This feature has no reference value");
    const expressions = next.pattern.trim() ? next.pattern.split(";").map(term => new RegExp(term.trim())) : [];
    const lower = bound(next.min), upper = bound(next.max);
    if (lower && upper && compare(lower, upper) > 0) throw new Error("Minimum exceeds maximum");
    if (next.choice === "any" && !expressions.length && !lower && !upper) this.#filters.delete(key);
    else this.#filters.set(key, Object.freeze({ ...next, expressions, lower, upper }));
    this.#page = 0; this.#revision++;
  }
  // [impl->req~configuration-reset~1]
  retainValueFilters(previous: MatrixModel): FilterTransfer {
    const oldSchema = previous.dataset.schema, schema = this.dataset.schema;
    const key = (d: ResultDeclaration) => JSON.stringify([d.abstract, d.path]);
    const index = (declarations: readonly ResultDeclaration[]) => {
      const groups = new Map<string, ResultDeclaration[]>();
      for (const d of declarations) { const group = groups.get(key(d)) ?? []; group.push(d); groups.set(key(d), group); }
      return groups;
    };
    const before = index(oldSchema.declarations), after = index(schema.declarations);
    const retained: string[] = [], omitted: { path: string; reason: string }[] = [];
    for (const { row, filter } of previous.activeFilters()) {
      if (!filter.pattern.trim() && !filter.min && !filter.max) continue;
      const path = row.names.join("/"), mapped: string[] = [];
      let reason: string | null = null;
      for (const uid of row.path) {
        const k = key(oldSchema.declaration(uid)), targets = after.get(k) ?? [];
        if (before.get(k)!.length > 1 || targets.length > 1) { reason = "Ambiguous declaration path"; break; }
        if (targets.length !== 1) { reason = "Declaration removed, renamed or changed kind"; break; }
        mapped.push(targets[0]!.uid);
      }
      if (!reason) {
        try { schema.project(mapped); } catch { reason = "Containment or inheritance projection changed"; }
      }
      if (!reason) {
        const oldRef = oldSchema.reference(row.declaration.uid), ref = schema.reference(mapped.at(-1)!);
        const normalize = (type: string | null | undefined) => type === "integer" ? "int" : type;
        if (!oldRef || !ref || normalize(oldRef.primitive) !== normalize(ref.primitive) || oldRef.set !== ref.set) reason = "Reference value type changed";
        else if (ref.primitive === null) reason = "Object-reference values contain instance identities that do not carry across generations";
      }
      if (reason) { omitted.push({ path, reason }); continue; }
      const target = this.#addRow(mapped);
      this.setFilter(target.key, { ...filter, choice: "any" }); retained.push(path);
    }
    return { retained, omitted };
  }
  clearFilter(key: string): void { this.row(key); this.#filters.delete(key); this.#page = 0; this.#revision++; }
  get variantRange(): ObjectiveRange { return Object.freeze({ min: this.#variantRange.min, max: this.#variantRange.max }); }
  // [impl->req~parallel-brushing~1]
  setVariantRange(changes: Partial<ObjectiveRange>): void {
    const current = this.variantRange, next = { ...current, ...changes }; next.min = next.min.trim(); next.max = next.max.trim();
    const lower = parseExactBound(next.min), upper = parseExactBound(next.max);
    if (lower && upper && compareExact(lower, upper) > 0) throw new Error("Minimum exceeds maximum");
    if (next.min === current.min && next.max === current.max) return;
    this.#variantRange = Object.freeze({ ...next, lower, upper }); this.#page = 0; this.#revision++;
  }
  resetFilters(): void { this.#variantRange = { min: "", max: "", lower: null, upper: null }; this.objectives.reset(); this.#filters.clear(); this.#page = 0; this.#revision++; }
  sortDirection(key: string): SortDirection { return this.#sort?.key === key ? this.#sort.direction : "original"; }
  sort(key: string, direction: SortDirection): void {
    if (!this.row(key).numeric) throw new Error("This row is not numeric");
    this.#sort = direction === "original" ? null : { key, direction }; this.#page = 0; this.#revision++;
  }
  page(value: number): void { if (!Number.isSafeInteger(value) || value < 0) throw new Error("Invalid variant page"); this.#objectiveRevision = this.objectives.revision; this.#page = value; this.#revision++; }
  rowPage(value: number): void { if (!Number.isSafeInteger(value) || value < 0) throw new Error("Invalid row page"); this.#rowPage = value; this.#revision++; }
  remove(id: string): void { if (this.dataset.remove(id)) this.#revision++; }
  undo(): void { if (this.dataset.undo() !== null) this.#revision++; }
  // [impl->req~saved-results~1]
  exportRecords(membership: ExportMembership, selection?: AnalysisSelection | null): readonly SolutionRecord[] {
    if (membership === "all") return this.dataset.exportRecords("retained");
    if (membership === "working") return this.dataset.exportRecords("working");
    if (membership === "matching") {
      // Preserve original retained order across every page, independent of active sorting.
      const matchingIds = new Set(this.snapshot().matching.map(v => v.id));
      return Object.freeze(this.dataset.records.filter(v => matchingIds.has(v.id)).map(v => v.record));
    }
    if (membership === "selected") {
      if (!selection) throw new Error("Selected export is only available when variant selection is enabled");
      return Object.freeze(selection.selected().map(v => v.record));
    }
    throw new Error(`Unsupported export membership: ${String(membership)}`);
  }
  // [impl->req~saved-results~1]
  exportData(membership: ExportMembership, selection?: AnalysisSelection | null): string {
    const records = this.exportRecords(membership, selection);
    return records.map(r => r.json).join("\n") + (records.length ? "\n" : "");
  }
  exportWorking(): string { return this.exportData("working"); }
  cell(row: MatrixRow, variant: ResultVariant): MatrixCell {
    const state = variant.states[this.#state];
    if (!state) return { text: "(state unavailable)", nodes: [], stateAvailable: false, numeric: null };
    const nodes = state.occurrences(row.path);
    const values = nodes.map(node => valueText(node.value));
    const text = !values.length ? row.valued ? "none" : "-" : values.length === 1 ? values[0]! : `{${values.join("; ")}}`;
    return { text, nodes, stateAvailable: true, numeric: nodes.length === 1 ? numeric(nodes[0]!.value) : null };
  }
  snapshot(): MatrixSnapshot {
    this.sync();
    if (this.#objectiveRevision !== this.objectives.revision) { this.#page = 0; this.#objectiveRevision = this.objectives.revision; }
    const working = this.dataset.working();
    const matching = working.filter(variant => {
      // [impl->req~objective-ranges~1]
      if (!this.objectives.matches(variant)) return false;
      // [impl->req~parallel-brushing~1]
      const range = this.#variantRange;
      if (range.lower || range.upper) { const ordinal = decimal(String(variant.ordinal)); if ((range.lower && compareExact(ordinal, range.lower) < 0) || (range.upper && compareExact(ordinal, range.upper) > 0)) return false; }
      for (const [key, f] of this.#filters) {
        const cell = this.cell(this.row(key), variant);
        if (!cell.stateAvailable) return false;
        if ((f.choice === "require" && !cell.nodes.length) || (f.choice === "exclude" && cell.nodes.length > 0)) return false;
        if (f.expressions.length && !f.expressions.some(expression => expression.test(cell.text))) return false;
        if ((f.lower || f.upper) && (!cell.numeric || (f.lower && compare(cell.numeric, f.lower) < 0) || (f.upper && compare(cell.numeric, f.upper) > 0))) return false;
      }
      return true;
    });
    if (this.#sort) {
      const row = this.row(this.#sort.key), descending = this.#sort.direction === "descending";
      const values = new Map(matching.map(v => [v.id, this.cell(row, v).numeric]));
      matching.sort((a, b) => {
        const av = values.get(a.id)!, bv = values.get(b.id)!;
        const order = av && bv ? compare(av, bv) : av ? 1 : bv ? -1 : 0;
        return (descending ? -order : order) || a.ordinal - b.ordinal;
      });
    }
    const terms = this.#query.toLowerCase().split(/[\s,]+/u).filter(Boolean), rows: MatrixRow[] = [];
    const matchesCells = (row: MatrixRow): boolean => {
      if (!row.valued) return false;
      for (const variant of matching) {
        const state = variant.states[this.#state];
        if (!state) continue;
        for (const node of state.occurrences(row.path)) {
          if (node.value.kind === "presence" || node.value.kind === "unavailable") continue;
          const lower = valueText(node.value).toLowerCase();
          if (terms.some(term => lower.includes(term))) return true;
        }
      }
      return false;
    };
    const visit = (parent: string | null): void => {
      for (const row of this.#children.get(parent) ?? []) {
        const matches = !terms.length
          || terms.some(term => `${row.names.join("/")} ${row.declaration.uid}`.toLowerCase().includes(term))
          || matchesCells(row);
        if (matches && (this.#qualities || !row.quality)) rows.push(row);
        if (terms.length || this.expanded(row)) visit(row.key);
      }
    };
    visit(null);
    this.#page = Math.min(this.#page, Math.max(0, Math.ceil(matching.length / MATRIX_COLUMNS) - 1));
    this.#rowPage = Math.min(this.#rowPage, Math.max(0, Math.ceil(rows.length / MATRIX_ROWS) - 1));
    const shownRows = rows.slice(this.#rowPage * MATRIX_ROWS, (this.#rowPage + 1) * MATRIX_ROWS);
    const uniform = new Set<string>();
    if (this.#distinct) for (const row of shownRows) {
      const first = matching[0] ? this.cell(row, matching[0]).text : null;
      if (matching.every(v => this.cell(row, v).text === first)) uniform.add(row.key);
    }
    return { rows: shownRows, variants: matching.slice(this.#page * MATRIX_COLUMNS, (this.#page + 1) * MATRIX_COLUMNS), matching, uniform,
      working: working.length, retained: this.dataset.records.length, totalRows: rows.length,
      missingStates: working.filter(v => !v.states[this.#state]).length, page: this.#page, rowPage: this.#rowPage };
  }
}
