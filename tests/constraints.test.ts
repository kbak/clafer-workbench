import { test } from "node:test";
import assert from "node:assert/strict";
import { MatrixModel } from "../src/results/matrix.ts";
import { ResultDataset } from "../src/results/store.ts";
import { featureConstraints } from "../src/results/constraints.ts";
import type { Declaration, DeclarationShape } from "../src/sessions/contract.ts";
const association = { identity: { runId: "run", documentId: "draft", revision: 1, sourceDigest: "source", toolchainRevision: "pinned" }, closureDigest: "imports" };
function d(uid: string, path = [uid], shape: Partial<DeclarationShape> = {}, abstract = false): Declaration {
  return { uid, path, abstract, shape: { parent: null, super: null, cardinality: { min: 0, max: -1 }, groupCardinality: { min: 0, max: -1, keyword: false }, reference: null, wireReference: null, ...shape } };
}
function model(declarations: Declaration[]): MatrixModel { return new MatrixModel(new ResultDataset(association, { declarations, error: null })); }
const key = (...path: string[]) => JSON.stringify(path);

// [utest->req~feature-constraints~1]
test("constraints use full projected source names and only feature choices even with hidden rows and no matches", () => {
  const m = model([d("Base", ["Base"], {}, true), d("f", ["Base", "c123_feature"], { parent: "Base" }), d("Item", ["Item"], { super: "Base" }),
    d("Other"), d("other", ["Other", "c123_feature"], { parent: "Other" }),
    d("price", ["price"], { wireReference: "int", reference: { primitive: "int", targets: [], set: true } })]);
  m.setFilter(key("Item", "f"), { choice: "require" }); m.setFilter(key("Other", "other"), { choice: "exclude" });
  m.setFilter(key("price"), { pattern: "2;4", min: "2", max: "4" });
  m.collapseAll(); m.search("missing"); m.showDistinct(true); m.sort(key("price"), "descending");
  const revision = m.revision, filters = m.activeFilters();
  assert.deepEqual(featureConstraints(m), { text: "[ some root.Item.c123_feature ]\n[ no root.Other.c123_feature ]\n", choices: 2, issues: [] });
  assert.equal(m.revision, revision); assert.deepEqual(m.activeFilters(), filters); assert.equal(m.dataset.records.length, 0);
  m.setFilter(key("price"), { choice: "require" }); assert.match(featureConstraints(m).text!, /\[ some root.price \]/);
  m.setFilter(key("Item", "f"), { choice: "any" }); assert.doesNotMatch(featureConstraints(m).text!, /root.Item/);
  m.resetFilters(); assert.deepEqual(featureConstraints(m), { text: "", choices: 0, issues: [] });
});

// [utest->req~feature-constraints~1]
test("deep and recursive projections retain names without emitting compiler or concrete IDs", () => {
  const declarations = [d("start", ["État'"])];
  for (let i = 0; i < 120; i++) declarations.push(d(`uid${i}`, ["État'", ...Array.from({ length: i + 1 }, (_, j) => `level${j}`)], { parent: i ? `uid${i - 1}` : "start" }));
  const m = model(declarations), path = ["start", ...Array.from({ length: 120 }, (_, i) => `uid${i}`)];
  m.setFilter(key(...path), { choice: "require" });
  assert.ok(!m.snapshot().rows.some(r => r.key === key(...path)), "the selected deep row is outside the rendered page");
  assert.equal(featureConstraints(m).text, `[ some root.État'.${Array.from({ length: 120 }, (_, i) => `level${i}`).join(".")} ]\n`);
  const recursive = model([d("Node", ["Node"], {}, true), d("child", ["Node", "child"], { parent: "Node", super: "Node" }), d("Root", ["Root"], { super: "Node" })]);
  recursive.toggle(recursive.row(key("Root", "child", "child")));
  recursive.setFilter(key("Root", "child", "child", "child"), { choice: "exclude" });
  assert.equal(featureConstraints(recursive).text, "[ no root.Root.child.child.child ]\n");
});

// [utest->req~feature-constraints~1]
test("ambiguous inheritance rejects the complete export without silently losing another choice", () => {
  const m = model([d("Base", ["Base"], {}, true), d("inherited", ["Base", "f"], { parent: "Base" }),
    d("Item", ["Item"], { super: "Base" }), d("own", ["Item", "f"], { parent: "Item" }), d("Valid")]);
  m.setFilter(key("Valid"), { choice: "require" }); m.setFilter(key("Item", "inherited"), { choice: "exclude" });
  const report = featureConstraints(m); assert.equal(report.text, null); assert.equal(report.choices, 2);
  assert.equal(report.issues.length, 1); assert.equal(report.issues[0]!.declaration, "Base/f"); assert.match(report.issues[0]!.message, /ambiguous in Item/);
  assert.equal(m.filter(key("Item", "inherited")).choice, "exclude", "filtering is independent of export availability");
  m.setFilter(key("Item", "inherited"), { choice: "any" }); assert.equal(featureConstraints(m).text, "[ some root.Valid ]\n");
});

// [utest->req~feature-constraints~1]
test("unrepresentable names cannot inject constraint text", () => {
  for (const name of ["Bad ]\n[ no Root", "root", "ref", "has space", "prefix.suffix", "no", "int", "bv8", "clafer", "always", "and", "never", "previous"]) {
    const m = model([d("uid", [name])]); m.setFilter(key("uid"), { choice: "require" });
    assert.equal(featureConstraints(m).text, null); assert.match(featureConstraints(m).issues[0]!.message, /cannot be exported/);
  }
  for (const allowed of ["H", "O", "P", "R", "S", "T", "previously", "release"]) {
    const m = model([d(allowed, [allowed])]); m.setFilter(key(allowed), { choice: "require" });
    assert.equal(featureConstraints(m).text, `[ some root.${allowed} ]\n`);
  }
  const nested = model([d("Item"), d("r", ["Item", "ref"], { parent: "Item" })]);
  nested.setFilter(key("Item", "r"), { choice: "require" });
  assert.equal(featureConstraints(nested).text, null); assert.match(featureConstraints(nested).issues[0]!.message, /"ref" cannot be exported/);
});

// [utest->req~feature-constraints~1]
test("inherited references on intermediate clafers cannot silently turn containment into target navigation", () => {
  const m = model([d("Target"), d("Base", ["Base"], { wireReference: "Target", reference: { primitive: null, targets: ["Target"], set: true } }, true),
    d("Item", ["Item"], { super: "Base" }), d("f", ["Item", "f"], { parent: "Item" })]);
  m.setFilter(key("Item", "f"), { choice: "require" });
  assert.equal(featureConstraints(m).text, null); assert.match(featureConstraints(m).issues[0]!.message, /reference-valued Item/);
  m.setFilter(key("Item", "f"), { choice: "any" }); m.setFilter(key("Item"), { choice: "require" });
  assert.equal(featureConstraints(m).text, "[ some root.Item ]\n", "choosing the valued clafer itself remains supported");
});
