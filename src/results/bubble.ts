import { chartPosition } from "./chart-scale.ts";
import { compareExact, decimal } from "./exact.ts";
import type { ObjectiveValue } from "./objectives.ts";
import type { MatrixModel } from "./matrix.ts";
import type { ResultVariant } from "./store.ts";
export type BubbleSlot = "x" | "y" | "color" | "size";
export type BubbleDimension = number | "variant" | null;
type NumberValue = Extract<ObjectiveValue, { kind: "number" }>;
export interface ChartDomain { readonly min: NumberValue; readonly max: NumberValue }
export interface BubblePoint {
  readonly variant: ResultVariant;
  readonly x: number;
  readonly y: number;
  readonly color: string;
  readonly radius: number;
  readonly values: Readonly<Record<BubbleSlot, string | null>>;
}
export interface BubbleSnapshot {
  readonly points: readonly BubblePoint[];
  readonly ghostPoints: readonly BubblePoint[];
  readonly unavailable: readonly { variant: ResultVariant; reason: string }[];
  readonly matching: readonly ResultVariant[];
  readonly working: number;
  readonly domains: Readonly<Record<BubbleSlot, ChartDomain | null>>;
}
export const bubbleSlots: readonly BubbleSlot[] = ["x", "y", "color", "size"];
function extent(values: readonly ObjectiveValue[]): ChartDomain | null {
  let min: NumberValue | null = null, max: NumberValue | null = null;
  for (const value of values) if (value.kind === "number") {
    if (!min || compareExact(value.exact, min.exact) < 0) min = value;
    if (!max || compareExact(value.exact, max.exact) > 0) max = value;
  }
  return min && max ? { min, max } : null;
}
function color(t: number): string {
  return t <= .5 ? `rgb(255, ${Math.round(t * 510)}, 0)` : `rgb(${Math.round((1 - t) * 510)}, ${Math.round(255 + (128 - 255) * (t * 2 - 1))}, 0)`;
}
// [impl->req~bubble-chart~1]
export class BubbleModel {
  readonly matrix: MatrixModel;
  readonly #assignments: Record<BubbleSlot, BubbleDimension>;
  #revision = 0;
  constructor(matrix: MatrixModel) {
    this.matrix = matrix; const count = matrix.objectives.goals.length;
    this.#assignments = { x: count ? 0 : "variant", y: count > 1 ? 1 : "variant", color: count > 2 ? 2 : null, size: count > 3 ? 3 : null };
  }
  get revision(): number { return this.#revision; }
  get assignments(): Readonly<Record<BubbleSlot, BubbleDimension>> { return Object.freeze({ ...this.#assignments }); }
  assign(slot: BubbleSlot, dimension: BubbleDimension): void {
    if (!bubbleSlots.includes(slot)) throw new Error("Unknown bubble assignment");
    const axis = slot === "x" || slot === "y", count = this.matrix.objectives.goals.length;
    if (dimension === null ? axis : dimension === "variant" ? !axis : !Number.isSafeInteger(dimension) || dimension < 0 || dimension >= count) throw new Error("Unknown or unsupported objective assignment");
    this.#assignments[slot] = dimension;
    if (axis && count === 1) this.#assignments[slot === "x" ? "y" : "x"] = dimension === "variant" ? 0 : "variant";
    this.#revision++;
  }
  value(variant: ResultVariant, dimension: Exclude<BubbleDimension, null>): ObjectiveValue {
    if (this.matrix.dataset.variant(variant.id) !== variant) throw new Error("Point belongs to another captured analysis");
    if (dimension === "variant") { const text = String(variant.ordinal); return { kind: "number", type: "int", text, exact: decimal(text) }; }
    return this.matrix.objectives.value(variant, dimension);
  }
  snapshot(): BubbleSnapshot {
    const matrix = this.matrix.snapshot(), working = this.matrix.dataset.working();
    if (!this.matrix.objectives.goals.length) return { points: [], ghostPoints: [], unavailable: [], matching: matrix.matching, working: working.length, domains: { x: null, y: null, color: null, size: null } };
    const domains = Object.fromEntries(bubbleSlots.map(slot => {
      const dimension = this.#assignments[slot];
      return [slot, dimension === null ? null : extent(working.map(variant => this.value(variant, dimension)))];
    })) as Record<BubbleSlot, ChartDomain | null>;
    const project = (variant: ResultVariant): BubblePoint => {
      const texts: Record<BubbleSlot, string | null> = { x: null, y: null, color: null, size: null };
      const position = (slot: BubbleSlot): number => {
        const dimension = this.#assignments[slot]; if (dimension === null) return .5;
        const value = this.value(variant, dimension), domain = domains[slot];
        if (value.kind === "unavailable") throw new Error(`${slot}: ${value.reason}`);
        if (!domain) throw new Error(`${slot}: no numeric domain`);
        texts[slot] = value.text;
        return chartPosition(value.exact, domain.min.exact, domain.max.exact);
      };
      const x = position("x"), y = position("y"), c = position("color"), size = position("size");
      return { variant, x, y, color: this.#assignments.color === null ? "#4b93a6" : color(c), radius: 8 + 8 * size, values: Object.freeze(texts) };
    };
    const points: BubblePoint[] = [], ghostPoints: BubblePoint[] = [], unavailable: { variant: ResultVariant; reason: string }[] = [];
    const matchingIds = new Set(matrix.matching.map(v => v.id));
    for (const variant of matrix.matching) {
      try { points.push(project(variant)); }
      catch (error) { unavailable.push({ variant, reason: error instanceof Error ? error.message : String(error) }); }
    }
    if (matrix.matching.length < working.length) {
      for (const variant of working) {
        if (matchingIds.has(variant.id)) continue;
        try { ghostPoints.push(project(variant)); }
        catch { /* Filtered-out working variants with unavailable coordinates are simply omitted as ghosts. */ }
      }
    }
    return { points, ghostPoints, unavailable, matching: matrix.matching, working: working.length, domains };
  }
}
