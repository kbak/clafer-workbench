import type { ObjectiveDeclaration } from "../sessions/contract.ts";
import { chartPosition, chartTick } from "./chart-scale.ts";
import { compareExact, decimal } from "./exact.ts";
import type { ObjectiveValue } from "./objectives.ts";
import type { AnalysisSelection } from "./selection.ts";
import type { ResultVariant } from "./store.ts";

type NumberValue = Extract<ObjectiveValue, { kind: "number" }>;
export interface SpiderVertex {
  readonly goalIndex: number;
  readonly value: ObjectiveValue;
  readonly position: number | null;
  readonly clamped: boolean;
  readonly reason?: string;
}
export interface SpiderSeries {
  readonly variant: ResultVariant;
  readonly colorIndex: number;
  readonly matching: boolean;
  readonly working: boolean;
  readonly vertices: readonly SpiderVertex[];
  readonly clampedCount: number;
  readonly missingCount: number;
}
export interface SpiderLevel {
  readonly fraction: number;
  readonly label: string;
}
export interface SpiderSnapshot {
  readonly goals: readonly ObjectiveDeclaration[];
  readonly maxValue: NumberValue;
  readonly levels: readonly SpiderLevel[];
  readonly series: readonly SpiderSeries[];
  readonly clamped: number;
  readonly incomplete: number;
}

const ZERO: NumberValue = Object.freeze({ kind: "number", type: "int", text: "0", exact: decimal("0") });
const FLOOR_MAX: NumberValue = Object.freeze({ kind: "number", type: "int", text: "10", exact: decimal("10") });
export const SPIDER_LEVELS = 4;

// [impl->req~spider-chart~1]
export class SpiderModel {
  readonly selection: AnalysisSelection;
  constructor(selection: AnalysisSelection) { this.selection = selection; }

  snapshot(): SpiderSnapshot {
    const matrix = this.selection.matrix;
    const goals = matrix.objectives.goals;
    const selected = this.selection.selected();
    const membership = this.selection.membership();
    let maxValue: NumberValue = FLOOR_MAX;
    const rawValues = new Map<string, readonly ObjectiveValue[]>();
    if (goals.length) {
      for (const variant of selected) {
        if (matrix.dataset.variant(variant.id) !== variant) throw new Error("Variant belongs to another analysis");
        const values = goals.map(goal => matrix.objectives.value(variant, goal.index));
        rawValues.set(variant.id, values);
        for (const value of values) {
          if (value.kind === "number" && compareExact(value.exact, maxValue.exact) > 0) maxValue = value;
        }
      }
    }
    const levels: SpiderLevel[] = [];
    for (let i = 1; i <= SPIDER_LEVELS; i++) {
      const fraction = i / SPIDER_LEVELS;
      let label: string;
      try { label = chartTick(ZERO.exact, maxValue.exact, fraction); }
      catch { label = "Unavailable"; }
      levels.push(Object.freeze({ fraction, label }));
    }
    const series: SpiderSeries[] = selected.map((variant, colorIndex) => {
      const values = rawValues.get(variant.id) ?? [];
      const vertices: SpiderVertex[] = goals.map((goal, idx) => {
        const value = values[idx]!;
        if (value.kind === "unavailable") {
          return Object.freeze({ goalIndex: goal.index, value, position: null, clamped: false, reason: value.reason });
        }
        if (compareExact(value.exact, ZERO.exact) < 0) {
          return Object.freeze({ goalIndex: goal.index, value, position: 0, clamped: true });
        }
        try {
          const position = chartPosition(value.exact, ZERO.exact, maxValue.exact);
          return Object.freeze({ goalIndex: goal.index, value, position, clamped: false });
        } catch (error) {
          return Object.freeze({
            goalIndex: goal.index,
            value,
            position: null,
            clamped: false,
            reason: error instanceof Error ? error.message : String(error),
          });
        }
      });
      const clampedCount = vertices.filter(v => v.clamped).length;
      const missingCount = vertices.filter(v => v.position === null).length;
      return Object.freeze({
        variant,
        colorIndex,
        matching: membership.matching.has(variant.id),
        working: membership.working.has(variant.id),
        vertices: Object.freeze(vertices),
        clampedCount,
        missingCount,
      });
    });
    return Object.freeze({
      goals,
      maxValue,
      levels: Object.freeze(levels),
      series: Object.freeze(series),
      clamped: series.filter(s => s.clampedCount > 0).length,
      incomplete: series.filter(s => s.missingCount > 0).length,
    });
  }
}
