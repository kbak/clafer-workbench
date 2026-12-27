import { test } from "node:test";
import assert from "node:assert/strict";
import { SpiderModel, SPIDER_LEVELS } from "../src/results/spider.ts";
import { AnalysisSelection } from "../src/results/selection.ts";
import { MatrixModel } from "../src/results/matrix.ts";
import { ResultDataset } from "../src/results/store.ts";
import type { ResultAssociation } from "../src/results/store.ts";
import type { Declaration, ObjectiveDeclaration } from "../src/sessions/contract.ts";
import type { SolutionRecord } from "../src/toolchain/contract.ts";

const association: ResultAssociation = {
  identity: { runId: "run", documentId: "doc", revision: 1, sourceDigest: "src", toolchainRevision: "pinned" },
  closureDigest: "imports",
};

function decl(uid: string, primitive: string | null = "int"): Declaration {
  return {
    uid,
    path: [uid],
    abstract: false,
    shape: {
      parent: null,
      super: null,
      cardinality: { min: 1, max: 1 },
      groupCardinality: { min: 0, max: -1, keyword: false },
      reference: primitive === null ? null : { primitive, targets: [], set: true },
      wireReference: primitive,
    },
  };
}

function goal(index: number, direction: "min" | "max", uid: string, unavailableReason?: string): ObjectiveDeclaration {
  return {
    index,
    direction,
    source: `<< ${direction} ${uid} >>`,
    expression: `${uid}.dref`,
    projection: unavailableReason
      ? { kind: "unavailable", reason: unavailableReason }
      : { kind: "reference", argument: { kind: "name", uid } },
    file: "model.cfr",
    line: index + 1,
  };
}

function record(entries: Record<string, { type: string; raw: string } | undefined>): SolutionRecord {
  const elements = Object.entries(entries)
    .filter(([, value]) => value !== undefined)
    .map(([uid, value]) => `{"ident":"${uid}","uid":"${uid}$1","cardMin":1,"cardMax":1,"reference":"${value!.type}","value":${value!.raw},"elements":[]}`);
  return { kind: "instance", json: `{"elements":[${elements.join(",")}]}` };
}

function setup(
  declarations: readonly Declaration[],
  goals: readonly ObjectiveDeclaration[],
  records: readonly SolutionRecord[],
): { dataset: ResultDataset; matrix: MatrixModel; selection: AnalysisSelection; spider: SpiderModel } {
  const dataset = new ResultDataset(association, { declarations, error: null, objectives: goals });
  dataset.append(association, records);
  const matrix = new MatrixModel(dataset, goals);
  const selection = new AnalysisSelection(matrix);
  const spider = new SpiderModel(selection);
  return { dataset, matrix, selection, spider };
}

// [utest->req~spider-chart~1]
test("empty selection and no-objective models report explicit empty states with common scale floor 10", () => {
  const noGoals = setup([decl("a")], [], [record({ a: { type: "int", raw: "5" } })]);
  noGoals.selection.set(noGoals.dataset.records[0]!.id, true);
  const emptyGoalsSnap = noGoals.spider.snapshot();
  assert.equal(emptyGoalsSnap.goals.length, 0);
  assert.equal(emptyGoalsSnap.series.length, 1);
  assert.equal(emptyGoalsSnap.series[0]!.vertices.length, 0);

  const emptySel = setup([decl("a"), decl("b")], [goal(0, "min", "a"), goal(1, "max", "b")], [
    record({ a: { type: "int", raw: "40" }, b: { type: "int", raw: "20" } }),
  ]);
  const emptySelSnap = emptySel.spider.snapshot();
  assert.equal(emptySelSnap.series.length, 0);
  assert.equal(emptySelSnap.maxValue.text, "10");
  assert.equal(emptySelSnap.levels.length, SPIDER_LEVELS);
  assert.deepEqual(emptySelSnap.levels.map(l => l.label), ["2.5", "5", "7.5", "10"]);
});

// [utest->req~spider-chart~1]
test("common raw scale uses max(10, observedMax) across all objectives without minimizing reversal and clamps negatives to 0", () => {
  const { dataset, selection, spider } = setup(
    [decl("cost", "decimal"), decl("gain", "decimal"), decl("score", "int")],
    [goal(0, "min", "cost"), goal(1, "max", "gain"), goal(2, "min", "score")],
    [
      record({ cost: { type: "decimal", raw: "-4.5" }, gain: { type: "decimal", raw: "6" }, score: { type: "int", raw: "2" } }),
      record({ cost: { type: "decimal", raw: "8" }, gain: { type: "decimal", raw: "-1.25" }, score: { type: "int", raw: "5" } }),
      record({ cost: { type: "decimal", raw: "20" }, gain: { type: "decimal", raw: "10" }, score: { type: "int", raw: "15" } }),
    ],
  );
  // First two variants have max 8 (< 10), so common raw scale stays at floor 10.
  selection.set(dataset.records[0]!.id, true);
  selection.set(dataset.records[1]!.id, true);
  const low = spider.snapshot();
  assert.equal(low.maxValue.text, "10");
  assert.deepEqual(low.levels.map(l => l.label), ["2.5", "5", "7.5", "10"]);
  assert.equal(low.clamped, 2);
  // Negative minimized cost clamps to 0 while keeping exact original text "-4.5".
  const v0 = low.series[0]!.vertices;
  assert.equal(v0[0]!.clamped, true);
  assert.equal(v0[0]!.position, 0);
  assert.equal(v0[0]!.value.kind === "number" ? v0[0]!.value.text : "", "-4.5");
  // Positive minimized score=2 is NOT reversed (2/10 = 0.2, not 0.8).
  assert.equal(v0[2]!.clamped, false);
  assert.ok(Math.abs(v0[2]!.position! - 0.2) < 1e-9);
  assert.ok(Math.abs(v0[1]!.position! - 0.6) < 1e-9);
  // Selecting the third variant raises common maxValue to 20 across ALL axes.
  selection.set(dataset.records[2]!.id, true);
  const high = spider.snapshot();
  assert.equal(high.maxValue.text, "20");
  assert.deepEqual(high.levels.map(l => l.label), ["5", "10", "15", "20"]);
  assert.ok(Math.abs(high.series[2]!.vertices[0]!.position! - 1) < 1e-9);
  assert.ok(Math.abs(high.series[2]!.vertices[1]!.position! - 0.5) < 1e-9);
  assert.ok(Math.abs(high.series[2]!.vertices[2]!.position! - 0.75) < 1e-9);
});

// [utest->req~spider-chart~1]
test("exact arithmetic distinguishes large integers and fractions, while unavailable or unrenderable coordinates never plot as 0", () => {
  const { dataset, selection, spider } = setup(
    [decl("big", "int"), decl("ratio", "real"), decl("missing", "int"), decl("huge", "decimal")],
    [
      goal(0, "max", "big"),
      goal(1, "min", "ratio"),
      goal(2, "max", "missing", "Unsupported operator"),
      goal(3, "max", "huge"),
    ],
    [
      record({
        big: { type: "int", raw: "9007199254740993" },
        ratio: { type: "real", raw: '{"type":"real","exact":"1/3"}' },
        missing: { type: "int", raw: "5" },
        huge: { type: "decimal", raw: "9007199254740992" },
      }),
    ],
  );
  selection.set(dataset.records[0]!.id, true);
  const snap = spider.snapshot();
  assert.equal(snap.maxValue.text, "9007199254740993");
  assert.equal(snap.incomplete, 1);
  const vertices = snap.series[0]!.vertices;
  assert.equal(vertices[0]!.position, 1);
  assert.ok(vertices[3]!.position !== null && vertices[3]!.position < 1);
  assert.equal(vertices[2]!.position, null);
  assert.equal(vertices[2]!.clamped, false);
  assert.equal(vertices[2]!.reason, "Unsupported operator");
  assert.equal(snap.series[0]!.missingCount, 1);

  // Relative decimal expansion beyond 20,000 digits becomes an explicit unrenderable vertex rather than crashing or plotting 0.
  const extreme = setup(
    [decl("a", "decimal"), decl("b", "decimal")],
    [goal(0, "max", "a"), goal(1, "max", "b")],
    [record({ a: { type: "decimal", raw: "1e25000" }, b: { type: "decimal", raw: "1" } })],
  );
  extreme.selection.set(extreme.dataset.records[0]!.id, true);
  const extremeSnap = extreme.spider.snapshot();
  assert.equal(extremeSnap.maxValue.text, "1e25000");
  assert.equal(extremeSnap.levels[0]!.label, "2.5e24999");
  assert.equal(extremeSnap.incomplete, 1);
  assert.equal(extremeSnap.series[0]!.vertices[1]!.position, null);
  assert.match(extremeSnap.series[0]!.vertices[1]!.reason!, /exceeds/);
});

// [utest->req~spider-chart~1]
test("unlimited selection retains filtered-out and working-removed variants with explicit membership flags", () => {
  const records = Array.from({ length: 6 }, (_, i) =>
    record({ a: { type: "int", raw: String(i + 1) }, b: { type: "int", raw: String((i + 1) * 3) } }),
  );
  const { dataset, matrix, selection, spider } = setup(
    [decl("a"), decl("b")],
    [goal(0, "min", "a"), goal(1, "max", "b")],
    records,
  );
  for (const v of dataset.records) selection.set(v.id, true);
  // Filter out variants with a < 4 and remove variant 6 from the working set.
  matrix.objectives.setRange(0, { min: "4" });
  matrix.remove(dataset.records[5]!.id);
  const snap = spider.snapshot();
  assert.equal(snap.series.length, 6, "no three-variant cap; filtered-out and removed variants stay selected");
  assert.equal(snap.maxValue.text, "18", "selected removed variant still contributes to selected common scale");
  assert.deepEqual(
    snap.series.map(s => ({ ordinal: s.variant.ordinal, matching: s.matching, working: s.working })),
    [
      { ordinal: 1, matching: false, working: true },
      { ordinal: 2, matching: false, working: true },
      { ordinal: 3, matching: false, working: true },
      { ordinal: 4, matching: true, working: true },
      { ordinal: 5, matching: true, working: true },
      { ordinal: 6, matching: false, working: false },
    ],
  );
});
