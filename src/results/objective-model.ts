import { compareExact, decimal } from "./exact.ts";
import type { ExactNumber } from "./exact.ts";
import { objectiveProjection, objectiveValue } from "./objectives.ts";
import type { ObjectiveValue } from "./objectives.ts";
import type { ObjectiveDeclaration } from "../sessions/contract.ts";
import type { ResultDataset, ResultVariant } from "./store.ts";

export interface ObjectiveRange { readonly min: string; readonly max: string }
export interface ObjectiveDomain {
  readonly min: Extract<ObjectiveValue, { kind: "number" }> | null;
  readonly max: Extract<ObjectiveValue, { kind: "number" }> | null;
  readonly unavailable: number;
}
interface ActiveRange extends ObjectiveRange { readonly lower: ExactNumber | null; readonly upper: ExactNumber | null }
const empty: ObjectiveRange = Object.freeze({ min: "", max: "" });
function term(text: string): ExactNumber {
  // Accept normal editing forms without passing exact input through binary64.
  const match = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/u.exec(text);
  if (!match || !(match[2] || match[3])) throw new Error("Enter an exact number, decimal or fraction");
  return decimal(`${match[1] === "-" ? "-" : ""}${(match[2] || "0").replace(/^0+(?=\d)/u, "")}${match[3] !== undefined ? `.${match[3] || "0"}` : ""}${match[4] !== undefined ? `e${match[4]}` : ""}`);
}
function bound(text: string): ExactNumber | null {
  if (!text) return null;
  const parts = text.split("/");
  if (parts.length === 1) return term(parts[0]!);
  if (parts.length !== 2) throw new Error("Enter an exact number, decimal or fraction");
  const a = term(parts[0]!.trim()), b = term(parts[1]!.trim());
  if (b.numerator === 0n) throw new Error("A rational denominator cannot be zero");
  let numerator = a.numerator * b.denominator, denominator = a.denominator * b.numerator;
  if (denominator < 0n) { numerator = -numerator; denominator = -denominator; }
  return Object.freeze({ numerator, denominator, exponent: a.exponent - b.exponent });
}

/** Captured objective definitions, cached exact values and independent range bounds. */
// [impl->req~objective-ranges~1]
export class ObjectiveModel {
  readonly dataset: ResultDataset;
  readonly goals: readonly ObjectiveDeclaration[];
  readonly #values = new Map<string, readonly ObjectiveValue[]>();
  readonly #ranges = new Map<number, ActiveRange>();
  readonly #domains: { min: Extract<ObjectiveValue, { kind: "number" }> | null; max: Extract<ObjectiveValue, { kind: "number" }> | null; unavailable: number }[];
  #seen = 0;
  #revision = 0;
  constructor(dataset: ResultDataset, goals: readonly ObjectiveDeclaration[] = []) {
    this.dataset = dataset;
    this.goals = Object.freeze(goals.map((goal, index) => {
      if (goal.index !== index) throw new Error("Invalid captured objective order");
      return Object.freeze({ ...goal, ...(goal.projection ? { projection: objectiveProjection(goal.projection, dataset.schema) } : {}) });
    }));
    this.#domains = goals.map(() => ({ min: null, max: null, unavailable: 0 }));
  }
  get revision(): number { return this.#revision; }
  private goal(index: number): ObjectiveDeclaration {
    if (!Number.isSafeInteger(index) || !this.goals[index]) throw new Error("Unknown captured objective");
    return this.goals[index]!;
  }
  value(variant: ResultVariant, index: number): ObjectiveValue {
    this.goal(index);
    if (this.dataset.variant(variant.id) !== variant) throw new Error("Objective input belongs to another captured dataset");
    let values = this.#values.get(variant.id);
    if (!values) { values = Object.freeze(this.goals.map(goal => Object.freeze(objectiveValue(this.dataset, variant, goal)))); this.#values.set(variant.id, values); }
    return values[index]!;
  }
  /** Observed bounds include every retained record, independently of display/filter/removal. */
  domain(index: number): ObjectiveDomain {
    this.goal(index);
    for (const variant of this.dataset.records.slice(this.#seen)) for (const goal of this.goals) {
      const value = this.value(variant, goal.index), domain = this.#domains[goal.index]!;
      if (value.kind === "unavailable") domain.unavailable++;
      else {
        if (!domain.min || compareExact(value.exact, domain.min.exact) < 0) domain.min = value;
        if (!domain.max || compareExact(value.exact, domain.max.exact) > 0) domain.max = value;
      }
    }
    this.#seen = this.dataset.records.length;
    return Object.freeze({ ...this.#domains[index]! });
  }
  range(index: number): ObjectiveRange { this.goal(index); const range = this.#ranges.get(index); return range ? Object.freeze({ min: range.min, max: range.max }) : empty; }
  active(): readonly { index: number; range: ObjectiveRange }[] { return [...this.#ranges.keys()].map(index => ({ index, range: this.range(index) })); }
  setRange(index: number, changes: Partial<ObjectiveRange>): void {
    const current = this.range(index), next = { ...current, ...changes }; next.min = next.min.trim(); next.max = next.max.trim();
    const lower = bound(next.min), upper = bound(next.max);
    if (lower && upper && compareExact(lower, upper) > 0) throw new Error("Minimum exceeds maximum");
    if (next.min === current.min && next.max === current.max) return;
    if (lower || upper) this.#ranges.set(index, Object.freeze({ ...next, lower, upper })); else this.#ranges.delete(index);
    this.#revision++;
  }
  reset(): void { this.#ranges.clear(); this.#revision++; }
  matches(variant: ResultVariant): boolean {
    if (this.dataset.variant(variant.id) !== variant) throw new Error("Objective input belongs to another captured dataset");
    for (const [index, range] of this.#ranges) {
      const value = this.value(variant, index);
      if (value.kind === "unavailable" || (range.lower && compareExact(value.exact, range.lower) < 0) || (range.upper && compareExact(value.exact, range.upper) > 0)) return false;
    }
    return true;
  }
}
