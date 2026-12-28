import { test } from "node:test";
import assert from "node:assert/strict";
import { ClaferToolchain, installationFromRoot } from "../server/toolchain.ts";
import { readExampleFile } from "../server/examples.ts";
import { savedData } from "../src/results/saved-data.ts";
import { ResultDataset } from "../src/results/store.ts";
import { MatrixModel } from "../src/results/matrix.ts";
import { AnalysisSelection } from "../src/results/selection.ts";
import { BubbleModel } from "../src/results/bubble.ts";
import { ParallelModel } from "../src/results/parallel.ts";
import { SpiderModel } from "../src/results/spider.ts";
import type { SourceDocument } from "../src/toolchain/contract.ts";

function toolchain(): ClaferToolchain {
  const root = process.env.CLAFER_TOOLCHAIN_ROOT;
  if (!root) throw new Error("Native parity corpus checks require CLAFER_TOOLCHAIN_ROOT");
  return new ClaferToolchain(installationFromRoot(root));
}

function doc(id: string, entry: string, text: string): SourceDocument {
  return { documentId: id, revision: 0, entry, files: { [entry]: text } };
}

// [utest->req~scale-accessibility~1]
test("complete 0.6.2 parity corpus covers static, relational, temporal, numeric and 1–5 objective catalogues", async () => {
  const tc = toolchain();

  // 1. Static feature model (Configure catalogue)
  const phoneSPLC = (await readExampleFile("configure", "Phone(SPLC).cfr"))!.text;
  const staticSolve = await tc.solve(
    doc("corpus-static", "Phone(SPLC).cfr", phoneSPLC),
    { tool: "configure", backend: "auto", scope: 1, limit: 3, scopeStrategy: "simple" },
  );
  assert.ok(staticSolve.records.length > 0, "static feature model produces configurations");
  assert.ok(staticSolve.records.every(r => r.kind === "instance"), "static feature model emits instances, not traces");

  // 2. Relational & inherited models (IDE catalogue)
  for (const file of ["person.cfr", "Telematics_PLA.cfr"] as const) {
    const text = (await readExampleFile("ide", file))!.text;
    const loaded = await tc.loadModel(doc(`corpus-${file}`, file, text), { tool: "ide" });
    assert.equal(loaded.status, "loaded", `${file} captures native declaration metadata`);
    assert.equal(loaded.declarations?.error, null);
    assert.ok((loaded.declarations?.declarations.length ?? 0) > 5);
  }

  // 3. Temporal models (IDE catalogue: Counter.cfr and CoffeeMachine.cfr)
  const counter = (await readExampleFile("ide", "Counter.cfr"))!.text;
  const temporalSolve = await tc.solve(
    doc("corpus-temporal", "Counter.cfr", counter),
    { tool: "ide", backend: "alloy", scope: 1, limit: 1, traceLength: 6, scopeStrategy: "simple" },
  );
  assert.equal(temporalSolve.records.length, 1);
  assert.equal(temporalSolve.records[0]!.kind, "trace");
  const coffee = (await readExampleFile("ide", "CoffeeMachine.cfr"))!.text;
  const coffeeCompile = await tc.compileAll(doc("corpus-coffee", "CoffeeMachine.cfr", coffee), { tool: "ide" });
  assert.ok(coffeeCompile.status === "complete" || coffeeCompile.status === "partial");
  assert.ok(coffeeCompile.outputs.some(o => o.format === "json" && o.artifact !== null));

  // 4. Numeric types: decimal, double, real
  for (const [file, backend] of [["Bike.cfr", "choco"], ["BikeDouble.cfr", "z3"], ["BikeReal.cfr", "z3"]] as const) {
    const text = (await readExampleFile("ide", file))!.text;
    const loaded = await tc.loadModel(doc(`corpus-num-${file}`, file, text), { tool: "ide" });
    assert.equal(loaded.status, "loaded", `${file} captures numeric declaration schema`);
    const solved = await tc.solve(
      doc(`corpus-num-solve-${file}`, file, text),
      { tool: "ide", backend, scope: 1, limit: 1, scopeStrategy: "simple" },
    );
    assert.equal(solved.records.length, 1, `${file} solves with ${backend}`);
    const dataset = new ResultDataset({ identity: solved.identity, closureDigest: solved.closure!.digest }, loaded.declarations!);
    dataset.append({ identity: solved.identity, closureDigest: solved.closure!.digest }, solved.records);
    assert.equal(dataset.records.length, 1);
  }

  // 5. Full 1–5 objective optimization catalogue
  const expectedObjectives: readonly [string, readonly ("min" | "max")[]][] = [
    ["MobilePhone_1.cfr", ["min"]],
    ["MobilePhone_2.cfr", ["min", "max"]],
    ["MobilePhone_3.cfr", ["min", "max", "max"]],
    ["MobilePhone_4.cfr", ["max", "max", "max", "min"]],
    ["MobilePhone_5.cfr", ["min", "max", "max", "min", "min"]],
    ["Car4D.cfr", ["min", "min", "max", "min"]],
    ["allocation.cfr", ["max"]],
    ["Bike.cfr", ["max", "min"]],
    ["BikeReal.cfr", ["max", "min"]],
    ["pt.cfr", ["min"]],
  ];
  for (const [file, directions] of expectedObjectives) {
    const text = (await readExampleFile("optimize", file))!.text;
    const loaded = await tc.loadModel(doc(`corpus-opt-${file}`, file, text), { tool: "optimize" });
    assert.equal(loaded.status, "loaded", `${file} loads natively for optimization`);
    assert.equal(loaded.declarations?.error, null);
    assert.deepEqual(
      (loaded.declarations?.objectives ?? []).map(o => o.direction),
      directions,
      `${file} exposes exact native objective count and directions`,
    );
  }
});

// [utest->req~scale-accessibility~1]
test("original 10,000-record PT1 dataset parses, filters, evaluates objectives, plots and exports without silent caps", async () => {
  const tc = toolchain();
  const ptCfr = (await readExampleFile("optimize", "pt.cfr"))!.text;
  const ptData = (await readExampleFile("optimize", "pt10000.data"))!.text;
  const loaded = await tc.loadModel(doc("corpus-pt10000", "pt.cfr", ptCfr), { tool: "optimize" });
  assert.equal(loaded.status, "loaded");
  const association = { identity: loaded.identity, closureDigest: loaded.closure!.digest };
  const dataset = new ResultDataset(association, loaded.declarations!);
  const records = savedData(ptData, dataset.schema);
  assert.equal(records.length, 10_000, "all 10,000 PT1 records parse atomically");
  dataset.append(association, records);

  const matrix = new MatrixModel(dataset, loaded.declarations!.objectives ?? []);
  const selection = new AnalysisSelection(matrix);
  const bubble = new BubbleModel(matrix);
  const parallel = new ParallelModel(matrix);
  const spider = new SpiderModel(selection);

  // Page 0 and page 99 (beyond legacy first-100 cap)
  const firstPage = matrix.snapshot();
  assert.equal(firstPage.retained, 10_000);
  assert.equal(firstPage.working, 10_000);
  assert.equal(firstPage.matching.length, 10_000);
  assert.equal(firstPage.variants.length, 100);
  assert.equal(firstPage.variants[0]!.ordinal, 1);
  assert.equal(firstPage.variants[99]!.ordinal, 100);

  matrix.page(99);
  const lastPage = matrix.snapshot();
  assert.equal(lastPage.variants.length, 100);
  assert.equal(lastPage.variants[0]!.ordinal, 9901);
  assert.equal(lastPage.variants[99]!.ordinal, 10_000);

  // Select 5 variants across pages 1, 25, 50, 75 and 100 without a 3-variant cap
  const picked = [0, 2499, 4999, 7499, 9999].map(i => dataset.records[i]!);
  for (const v of picked) selection.set(v.id, true);
  assert.equal(selection.size, 5);
  assert.ok(selection.comparison().length > 0);
  assert.equal(spider.snapshot().series.length, 5);

  // Bubble & Parallel plot all 10,000 variants without silent caps
  const bubbleSnap = bubble.snapshot();
  assert.equal(bubbleSnap.points.length, 10_000);
  assert.equal(bubbleSnap.unavailable.length, 0);
  const parallelSnap = parallel.snapshot();
  assert.equal(parallelSnap.lines.length, 10_000);
  assert.equal(parallelSnap.matching.length, 10_000);

  // Feature filter + objective range filter across all 10,000 records
  const f1Row = matrix.rows().find(r => r.names.join("/") === "myEntity/f1")!;
  matrix.setFilter(f1Row.key, { choice: "require" });
  const domain0 = matrix.objectives.domain(0);
  assert.ok(domain0.min && domain0.max);
  const midpoint = String(Math.floor((Number(domain0.min.text) + Number(domain0.max.text)) / 2));
  matrix.objectives.setRange(0, { min: domain0.min.text, max: midpoint });
  const narrowed = matrix.snapshot();
  assert.ok(narrowed.matching.length > 0 && narrowed.matching.length < 10_000);

  // Working removal keeps retained count and selected membership distinct
  matrix.remove(dataset.records[0]!.id);
  assert.equal(matrix.exportRecords("all", selection).length, 10_000);
  assert.equal(matrix.exportRecords("working", selection).length, 9_999);
  assert.equal(matrix.exportRecords("matching", selection).length, matrix.snapshot().matching.length);
  const selectedExport = matrix.exportRecords("selected", selection);
  assert.equal(selectedExport.length, 5);
  assert.deepEqual(selectedExport.map(r => r.json), picked.map(v => v.record.json));
});
