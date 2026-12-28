import { test } from "node:test";
import assert from "node:assert/strict";
import { ClaferToolchain, installationFromRoot } from "../server/toolchain.ts";
import { ResultDataset } from "../src/results/store.ts";
import { MatrixModel, valueText } from "../src/results/matrix.ts";
import { featureConstraints } from "../src/results/constraints.ts";
import type { Backend } from "../src/toolchain/contract.ts";
const root = process.env.CLAFER_TOOLCHAIN_ROOT;
if (!root) throw new Error("Constraint checks require the pinned native toolchain");
const native = new ClaferToolchain(installationFromRoot(root));
async function load(text: string, backend: Backend = "choco", files: Record<string, string> = {}) {
  const result = await native.solve({ documentId: "choices", revision: 2, entry: "model.cfr", files: { ...files, "model.cfr": text } },
    { backend, tool: "configure", scope: 3, limit: 100 });
  assert.equal(result.outcome.kind, "exhausted", JSON.stringify(result)); assert.ok(result.closure); assert.ok(result.declarations);
  const association = { identity: result.identity, closureDigest: result.closure.digest }, dataset = new ResultDataset(association, result.declarations);
  dataset.append(association, result.records); return new MatrixModel(dataset);
}
const row = (model: MatrixModel, path: string) => model.rows().find(r => r.names.join("/") === path)!;
const occurrenceCounts = (model: MatrixModel, path: string) => new Set(model.snapshot().matching.map(v => model.cell(row(model, path), v).nodes.length));

for (const backend of ["choco", "alloy"] as const) {
  // [utest->req~feature-constraints~1]
  test(`${backend}: reusable inherited choices match existential presence across repeated parent instances`, async () => {
    const source = "abstract Base\n  feature ?\nItem : Base 2\n";
    const model = await load(source, backend); assert.deepEqual(occurrenceCounts(model, "Item/feature"), new Set([0, 1, 2]));
    const feature = row(model, "Item/feature");
    model.setFilter(feature.key, { choice: "require" }); const require = featureConstraints(model);
    assert.equal(require.text, "[ some root.Item.feature ]\n");
    const required = await load(source + require.text, backend);
    assert.deepEqual(occurrenceCounts(required, "Item/feature"), new Set([1, 2]), "some parents may lack the feature");
    assert.deepEqual(occurrenceCounts(required, "Item/feature"), occurrenceCounts(model, "Item/feature"));
    model.setFilter(feature.key, { choice: "exclude" }); const excluded = await load(source + featureConstraints(model).text, backend);
    assert.deepEqual(occurrenceCounts(excluded, "Item/feature"), new Set([0]));
    assert.equal(excluded.dataset.records.length, model.snapshot().matching.length);
  });
}
// [utest->req~feature-constraints~1]
test("native repeated-name and imported deep paths use the chosen containment projection", async () => {
  const source = "//# OPTIONS --import=base.cfr\nA : Base\nB : Base\n";
  const files = { "base.cfr": "abstract Base\n  branch\n    inner\n      f ?\n" };
  const model = await load(source, "choco", files);
  model.setFilter(row(model, "A/branch/inner/f").key, { choice: "require" });
  model.setFilter(row(model, "B/branch/inner/f").key, { choice: "exclude" });
  const constraints = featureConstraints(model); assert.equal(constraints.issues.length, 0);
  const constrained = await load(source + constraints.text, "choco", files);
  assert.equal(constrained.dataset.records.length, 1); assert.equal(model.snapshot().matching.length, 1);
  assert.deepEqual(occurrenceCounts(constrained, "A/branch/inner/f"), new Set([1]));
  assert.deepEqual(occurrenceCounts(constrained, "B/branch/inner/f"), new Set([0]));
});
// [utest->req~feature-constraints~1]
test("reference-traversing export rejects a native counterexample that selects the target's child instead", async () => {
  const source = "Target\n  f ?\nref -> Target\n  f ?\n";
  const model = await load(source); model.setFilter(row(model, "ref/f").key, { choice: "require" });
  assert.deepEqual(occurrenceCounts(model, "ref/f"), new Set([1]));
  const report = featureConstraints(model); assert.equal(report.text, null); assert.match(report.issues[0]!.message, /reference-valued ref/);
  const legacyPath = await load(source + "[ some root.ref.f ]\n");
  assert.deepEqual(occurrenceCounts(legacyPath, "ref/f"), new Set([0, 1]), "this path must not be advertised as the captured containment filter");
  assert.deepEqual(occurrenceCounts(legacyPath, "Target/f"), new Set([1]));
});
// [utest->req~feature-constraints~1]
test("generated constraints exclude quality/value filters even when those filters hide all remaining variants", async () => {
  const source = "Product\n  f ?\n  cost -> int\n  [ cost >= 0 && cost <= 2 ]\n";
  const model = await load(source); model.setFilter(row(model, "Product/f").key, { choice: "require" });
  model.setFilter(row(model, "Product/cost").key, { min: "9", pattern: "9" }); assert.equal(model.snapshot().matching.length, 0);
  const constrained = await load(source + featureConstraints(model).text); assert.equal(constrained.dataset.records.length, 3);
  assert.deepEqual(new Set(constrained.dataset.records.flatMap(v => constrained.cell(row(constrained, "Product/cost"), v).nodes.map(n => valueText(n.value)))), new Set(["0", "1", "2"]));
});
// [utest->req~feature-constraints~1]
test("one-state temporal choices recompile with native root-qualified presence meaning", async () => {
  const source = "initial Anchor\nfinal Feature ?\n";
  const model = await load(source, "alloy"); model.setFilter(row(model, "Feature").key, { choice: "exclude" });
  const constrained = await load(source + featureConstraints(model).text, "alloy");
  assert.equal(constrained.dataset.records.length, 1); assert.deepEqual(occurrenceCounts(constrained, "Feature"), new Set([0]));
  assert.ok(constrained.dataset.records.every(r => r.record.kind === "trace" && r.states.length === 1));
});
// [utest->req~feature-constraints~1]
test("an ambiguous inherited path is rejected consistently with native name resolution", async () => {
  const source = "abstract Base\n  f ?\nItem : Base\n  f ?\n";
  const model = await load(source), inherited = model.rows().find(r => r.names.join("/") === "Item/f" && r.declaration.path[0] === "Base")!;
  model.setFilter(inherited.key, { choice: "require" }); assert.equal(featureConstraints(model).text, null);
  assert.match(featureConstraints(model).issues[0]!.message, /ambiguous/);
  const compiled = await native.compile({ documentId: "ambiguous", revision: 0, entry: "model.cfr", files: { "model.cfr": source + "[ some root.Item.f ]\n" } });
  assert.notEqual(compiled.process.code, 0); assert.match(compiled.process.stderr + compiled.process.stdout, /unique|ambiguous/);
});

// [utest->req~feature-constraints~1]
test("presence choices on optional valued leaves remain presence constraints even for zero and references", async () => {
  const source = "Target\nnumber -> int ?\n[ number = 0 || no number ]\nlink -> Target ?\n";
  const model = await load(source); model.setFilter(row(model, "number").key, { choice: "require" }); model.setFilter(row(model, "link").key, { choice: "exclude" });
  const report = featureConstraints(model); assert.equal(report.issues.length, 0);
  const constrained = await load(source + report.text); assert.equal(constrained.dataset.records.length, 1);
  assert.deepEqual(occurrenceCounts(constrained, "number"), new Set([1])); assert.deepEqual(occurrenceCounts(constrained, "link"), new Set([0]));
  assert.equal(valueText(constrained.cell(row(constrained, "number"), constrained.dataset.records[0]!).nodes[0]!.value), "0");
});

// [utest->req~feature-constraints~1]
test("nested clafers named ref are rejected consistently with native dereference resolution", async () => {
  const source = "Item\n  ref ?\n";
  const model = await load(source); model.setFilter(row(model, "Item/ref").key, { choice: "require" });
  const report = featureConstraints(model); assert.equal(report.text, null);
  assert.match(report.issues[0]!.message, /"ref" cannot be exported/);
  const compiled = await native.compile({ documentId: "nested-ref", revision: 0, entry: "model.cfr", files: { "model.cfr": source + "[ some root.Item.ref ]\n" } });
  assert.notEqual(compiled.process.code, 0);
  const topSource = "ref ?\n";
  const topModel = await load(topSource); topModel.setFilter(row(topModel, "ref").key, { choice: "require" });
  const topReport = featureConstraints(topModel); assert.equal(topReport.text, "[ some root.ref ]\n");
  const topConstrained = await load(topSource + topReport.text);
  assert.deepEqual(occurrenceCounts(topConstrained, "ref"), new Set([1]));
});

// [utest->req~feature-constraints~1]
test("valid non-reserved 0.6.2 identifiers export cleanly and recompile natively", async () => {
  const names = ["H", "O", "P", "R", "S", "T", "previously", "release"];
  const source = names.map(name => `${name} ?\n`).join("") + names.slice(1).map(name => `[ H <=> ${name} ]\n`).join("");
  const model = await load(source);
  assert.equal(model.dataset.records.length, 2);
  for (const name of names) model.setFilter(row(model, name).key, { choice: "require" });
  const report = featureConstraints(model);
  assert.equal(report.issues.length, 0);
  const constrained = await load(source + report.text);
  assert.equal(constrained.dataset.records.length, 1);
  for (const name of names) assert.deepEqual(occurrenceCounts(constrained, name), new Set([1]));
});
