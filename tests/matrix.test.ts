import { test } from "node:test";
import assert from "node:assert/strict";
import { MatrixModel, MATRIX_COLUMNS, MATRIX_ROWS } from "../src/results/matrix.ts";
import { ResultDataset } from "../src/results/store.ts";
import type { Declaration, DeclarationShape } from "../src/sessions/contract.ts";
import type { SolutionRecord } from "../src/toolchain/contract.ts";
const association = { identity: { runId: "run", documentId: "draft", revision: 1, sourceDigest: "source", toolchainRevision: "pinned" }, closureDigest: "imports" };
function d(uid: string, path = [uid], options: Partial<DeclarationShape> = {}, abstract = false): Declaration {
  return { uid, path, abstract, shape: { parent: null, super: null, cardinality: { min: 0, max: -1 }, groupCardinality: { min: 0, max: -1, keyword: false }, wireReference: null, reference: null, ...options } };
}
function valued(uid: string, primitive = "int", path = [uid], parent: string | null = null): Declaration {
  return d(uid, path, { parent, wireReference: primitive, reference: { primitive, targets: [], set: true } });
}
function element(uid: string, options: Record<string, unknown> = {}): Record<string, unknown> { return { ident: uid.split("$")[0], uid, cardMin: 0, cardMax: -1, elements: [], ...options }; }
function rec(elements: unknown[]): SolutionRecord { return { kind: "instance", json: JSON.stringify({ elements }) }; }
function numericRecord(values: string[], other: unknown[] = [], type = "int"): SolutionRecord {
  const nodes = values.map((text, i) => `{"ident":"n","uid":"n$${i}","cardMin":0,"cardMax":-1,"reference":"${type}","value":${type === "real" ? JSON.stringify({ type: "real", exact: text }) : text},"elements":[]}`);
  return { kind: "instance", json: `{"elements":[${[...nodes, ...other.map(v => JSON.stringify(v))].join(",")}]}` };
}
function model(declarations: Declaration[], records: SolutionRecord[] = [], qualities: string[] = []): MatrixModel {
  const dataset = new ResultDataset(association, { declarations, qualityAttributes: qualities, error: null });
  dataset.append(association, records); return new MatrixModel(dataset);
}
function row(m: MatrixModel, path: string[]) { return m.row(JSON.stringify(path)); }
const ids = (m: MatrixModel) => m.snapshot().matching.map(v => v.ordinal);

// [utest->req~matrix-rows~1]
test("rows follow native own-before-inherited ordering with independent search, collapse and full paths", () => {
  const m = model([d("Base", ["Base"], {}, true), d("inherited", ["Base", "inherited"], { parent: "Base" }),
    d("Device", ["Device"], { super: "Base" }), d("branch", ["Device", "branch"], { parent: "Device" }), d("leaf", ["Device", "branch", "leaf"], { parent: "branch" }),
    d("Other"), d("otherLeaf", ["Other", "leaf"], { parent: "Other" })]);
  const paths = () => m.snapshot().rows.map(r => r.names.join("/"));
  assert.deepEqual(paths(), ["Device", "Device/branch", "Device/branch/leaf", "Device/inherited", "Other", "Other/leaf"]);
  m.toggle(row(m, ["Device"])); assert.deepEqual(paths(), ["Device", "Other", "Other/leaf"]);
  m.search("device/branch/leaf, OTHER/leaf"); assert.deepEqual(paths(), ["Device/branch/leaf", "Other/leaf"]);
  m.search(""); assert.deepEqual(paths(), ["Device", "Other", "Other/leaf"], "search must not expand the saved tree");
  m.expandAll(); assert.equal(paths().length, 6); m.collapseAll(); assert.deepEqual(paths(), ["Device", "Other"]);
  const withValues = model([d("Flag"), valued("label", "string"), valued("price")], [
    rec([element("Flag$0"), element("label$0", { reference: "string", value: "Titanium" }), element("price$0", { reference: "int", value: 425 })]),
  ]);
  withValues.search("TITANIUM"); assert.deepEqual(withValues.snapshot().rows.map(r => r.names.join("/")), ["label"]);
  withValues.search("425, titanium"); assert.deepEqual(withValues.snapshot().rows.map(r => r.names.join("/")), ["label", "price"]);
  withValues.search("yes"); assert.deepEqual(withValues.snapshot().rows.map(r => r.names.join("/")), [], "presence-only text does not produce false cell-value matches");
});

// [utest->req~matrix-rows~1]
test("recursive rows expose finite observed projections and let explicit expansion reveal another level", () => {
  const m = model([d("Node", ["Node"], {}, true), d("child", ["Node", "child"], { parent: "Node", super: "Node" }), d("Root", ["Root"], { super: "Node" })]);
  assert.equal(m.rows().length, 3);
  const frontier = row(m, ["Root", "child", "child"]); assert.equal(m.expanded(frontier), false);
  m.toggle(frontier); assert.ok(row(m, ["Root", "child", "child", "child"])); assert.equal(m.rows().length, 4);
  let child = element("child$3", { super: "Node" });
  for (let i = 2; i >= 0; i--) child = element(`child$${i}`, { super: "Node", elements: [child] });
  const observed = rec([element("Root$0", { super: "Node", elements: [child] })]);
  m.dataset.append(association, [observed]); m.sync(); m.expandAll();
  assert.equal(m.rows().length, 5); assert.equal(m.snapshot().rows.length, 5);
  assert.equal(m.cell(row(m, ["Root", "child", "child", "child", "child"]), m.dataset.records[0]!).nodes[0]!.id, "child$3");
});

// [utest->req~matrix-filters~1]
test("feature/value/range filters compose, and invalid edits retain the last matching set and filter", () => {
  const m = model([d("A"), valued("s", "string"), valued("n")], [
    numericRecord(["9007199254740992"], [element("A$0"), element("s$0", { reference: "string", value: "Alpha" })]),
    numericRecord(["9007199254740993"], [element("A$0"), element("s$0", { reference: "string", value: "beta" })]),
    numericRecord(["9007199254740994"], [element("s$0", { reference: "string", value: "alpha" })]),
    rec([element("A$0"), element("s$0", { reference: "string" })]),
  ]);
  const a = row(m, ["A"]), s = row(m, ["s"]), n = row(m, ["n"]);
  m.setFilter(s.key, { pattern: "^Alpha$; ^beta$" }); assert.deepEqual(ids(m), [1, 2]);
  m.setFilter(n.key, { min: "9007199254740993", max: "9007199254740993" }); assert.deepEqual(ids(m), [2]);
  const before = m.filter(s.key), revision = m.revision;
  assert.throws(() => m.setFilter(s.key, { pattern: "[" })); assert.deepEqual(m.filter(s.key), before); assert.equal(m.revision, revision); assert.deepEqual(ids(m), [2]);
  assert.throws(() => m.setFilter(n.key, { min: "10", max: "9" }), /Minimum/); assert.deepEqual(ids(m), [2]);
  assert.throws(() => m.setFilter(n.key, { min: "1/0" })); assert.deepEqual(ids(m), [2]);
  m.setFilter(a.key, { choice: "exclude" }); assert.deepEqual(ids(m), []);
  m.setFilter(a.key, { choice: "require" }); assert.deepEqual(ids(m), [2]);
  m.search("s"); m.showDistinct(true); m.remove(m.dataset.records[0]!.id); m.resetFilters();
  assert.equal(m.query, "s"); assert.equal(m.distinct, true); assert.deepEqual(ids(m), [2, 3, 4]);
  m.setFilter(s.key, { choice: "require" }); assert.deepEqual(ids(m), [2, 3, 4], "an unavailable value still has a present feature");
  m.setFilter(s.key, { pattern: "^alpha$" }); assert.deepEqual(ids(m), [3], "regex remains case-sensitive");
});

// [utest->req~matrix-filters~1]
test("single numeric sorting is exact and stable; missing, repeated and unordered cells keep the legacy group positions", () => {
  const m = model([valued("n", "real")], [numericRecord(["9007199254740993"], [], "real"), rec([]), numericRecord(["9007199254740992"], [], "real"),
    numericRecord(["1/3"], [], "real"), numericRecord(["2/6"], [], "real"), numericRecord(["1", "2"], [], "real")]);
  const key = row(m, ["n"]).key;
  m.sort(key, "ascending"); assert.deepEqual(ids(m), [2, 6, 4, 5, 3, 1]);
  m.sort(key, "descending"); assert.deepEqual(ids(m), [1, 3, 4, 5, 2, 6]);
  m.sort(key, "original"); assert.deepEqual(ids(m), [1, 2, 3, 4, 5, 6]);
  m.setFilter(key, { min: "1/3", max: "1/3" }); assert.deepEqual(ids(m), [4, 5]);
  m.setFilter(key, { min: "0.333333333333333333333333333334", max: "Infinity" }); assert.deepEqual(ids(m), [1, 3]);
  const special = model([valued("n", "double")], [numericRecord(["0.1"], [], "double"), rec([element("n$0", { reference: "double", value: { type: "double", value: "NaN" } })]),
    rec([element("n$0", { reference: "double", value: { type: "double", value: "Infinity" } })]), rec([element("n$0", { reference: "double", value: { type: "double", value: "-Infinity" } })])]);
  special.sort(key, "ascending"); assert.deepEqual(ids(special), [2, 4, 1, 3]);
  special.sort(key, "descending"); assert.deepEqual(ids(special), [3, 1, 4, 2]);
  special.setFilter(key, { min: "0.1", max: "0.1" }); assert.deepEqual(ids(special), [], "binary64 0.1 is greater than exact decimal 0.1");
});

// [utest->req~matrix-filters~1]
// [utest->req~matrix-dock~1]
test("Distinct considers all matching variants beyond the page and never deduplicates; working export ignores filters", () => {
  const records = Array.from({ length: 250 }, (_, i) => numericRecord([String(i === 249 ? 2 : 1)]));
  const m = model([valued("n")], records), key = row(m, ["n"]).key;
  m.showDistinct(true); let view = m.snapshot();
  assert.equal(view.variants.length, MATRIX_COLUMNS); assert.equal(view.uniform.has(key), false);
  m.page(2); view = m.snapshot(); assert.equal(view.variants.length, 50); assert.equal(view.uniform.has(key), false);
  m.setFilter(key, { max: "1" }); view = m.snapshot(); assert.equal(view.matching.length, 249); assert.equal(view.uniform.has(key), true);
  m.page(2); m.remove(m.dataset.records[10]!.id); view = m.snapshot();
  assert.equal(view.working, 249); assert.equal(view.retained, 250); assert.equal(view.matching.length, 248); assert.equal(view.variants.length, 48);
  assert.equal(m.exportWorking(), records.filter((_, i) => i !== 10).map(r => r.json).join("\n") + "\n");
  m.undo(); assert.equal(m.dataset.working()[10]!.ordinal, 11); assert.equal(m.exportWorking(), records.map(r => r.json).join("\n") + "\n");
});

// [utest->req~matrix-rows~1]
// [utest->req~matrix-dock~1]
test("quality visibility follows compiler metadata and total_ exceptions, with filters retained", () => {
  const m = model([d("part"), valued("cost", "int", ["part", "cost"], "part"), valued("price"), valued("total_cost"), valued("notQuality")], [], ["cost", "price", "total_cost"]);
  m.setFilter(row(m, ["part", "cost"]).key, { min: "5" }); m.showQualities(false);
  assert.deepEqual(m.snapshot().rows.map(r => r.declaration.uid), ["part", "total_cost", "notQuality"]);
  assert.equal(m.activeFilters().length, 1); m.showQualities(true); assert.equal(m.snapshot().rows.length, 5);
});

// [utest->req~matrix-dock~1]
test("traces remain variants, missing selected states are distinct from absent features, and state filters do not mutate records", () => {
  const state = (present: boolean) => ({ elements: present ? [element("A$0")] : [] });
  const records: SolutionRecord[] = [{ kind: "trace", json: JSON.stringify({ states: [state(false), state(true)], loop: 1 }) },
    { kind: "trace", json: JSON.stringify({ states: [state(true)], loop: 0 }) }];
  const m = model([d("A")], records), a = row(m, ["A"]);
  assert.equal(m.temporal, true); assert.equal(m.stateCount, 2); m.selectState(1);
  assert.equal(m.snapshot().missingStates, 1); assert.equal(m.cell(a, m.dataset.records[1]!).stateAvailable, false);
  assert.equal(m.snapshot().working, 2); m.setFilter(a.key, { choice: "require" }); assert.deepEqual(ids(m), [1]);
  m.setFilter(a.key, { choice: "exclude" }); assert.deepEqual(ids(m), [], "unknown state cannot mean absent feature");
  m.resetFilters(); assert.equal(m.state, 1); assert.equal(m.exportWorking(), records.map(r => r.json).join("\n") + "\n");
  assert.equal(model([d("A")], [rec([])]).temporal, false);
});

// [utest->req~matrix-rows~1]
// [utest->req~matrix-dock~1]
test("row and variant windows reach the entire large dataset and appended records retain navigation/filters", () => {
  const declarations = Array.from({ length: 500 }, (_, i) => d(`feature${i}`));
  const m = model(declarations, Array.from({ length: 10000 }, () => rec([element("feature499$0")])));
  let view = m.snapshot(); assert.equal(view.rows.length, MATRIX_ROWS); assert.equal(view.variants.length, MATRIX_COLUMNS); assert.equal(view.working, 10000);
  m.rowPage(6); m.page(99); view = m.snapshot(); assert.equal(view.rows.length, 20); assert.equal(view.rows.at(-1)!.declaration.uid, "feature499"); assert.equal(view.variants.at(-1)!.ordinal, 10000);
  m.setFilter(row(m, ["feature499"]).key, { choice: "require" }); m.page(99);
  m.dataset.append(association, [rec([]), rec([element("feature499$0")])]); m.sync(); view = m.snapshot();
  assert.equal(view.page, 99); assert.equal(view.rowPage, 6); assert.equal(view.matching.length, 10001); assert.equal(view.working, 10002);
  m.page(100); assert.equal(m.snapshot().variants[0]!.ordinal, 10002);
});


// [utest->req~configuration-reset~1]
test("reload retains exact primitive value filters across UID shifts, resets choices, and includes hidden rows", () => {
  const before = model([d("oldRoot", ["Product"]), valued("oldCost", "real", ["Product", "cost"], "oldRoot"), valued("oldLabel", "string", ["label"])]);
  const cost = row(before, ["oldRoot", "oldCost"]), label = row(before, ["oldLabel"]);
  before.setFilter(cost.key, { choice: "require", min: "9007199254740993/7", max: "9007199254740994/7" });
  before.setFilter(label.key, { choice: "exclude", pattern: "^α$; ^beta$" });
  before.collapseAll(); before.search("nothing"); before.showDistinct(true);
  const next = model([d("newRoot", ["Product"]), valued("newCost", "real", ["Product", "cost"], "newRoot"), valued("newLabel", "string", ["label"])]);
  const report = next.retainValueFilters(before);
  assert.deepEqual(report, { retained: ["Product/cost", "label"], omitted: [] });
  assert.deepEqual(next.filter(row(next, ["newRoot", "newCost"]).key), { choice: "any", pattern: "", min: "9007199254740993/7", max: "9007199254740994/7" });
  assert.deepEqual(next.filter(row(next, ["newLabel"]).key), { choice: "any", pattern: "^α$; ^beta$", min: "", max: "" });
  assert.equal(next.query, ""); assert.equal(next.distinct, false); assert.equal(next.dataset.canUndo, false); assert.equal(next.snapshot().retained, 0);
  assert.equal(before.filter(cost.key).choice, "require", "the retained old view is not mutated");
});

// [utest->req~configuration-reset~1]
test("reload explains removed, ambiguous, changed-type and object-identity filter omissions", () => {
  const ref = d("ref", ["ref"], { reference: { primitive: null, targets: ["target"], set: false }, wireReference: "target" });
  const bag = d("bag", ["bag"], { reference: { primitive: "int", targets: [], set: false }, wireReference: "int" });
  const old = model([valued("removed"), valued("ambiguous"), valued("changed"), bag, d("target"), ref]);
  for (const id of ["removed", "ambiguous", "changed", "bag"]) old.setFilter(row(old, [id]).key, { min: "1" });
  old.setFilter(row(old, ["ref"]).key, { pattern: "target\\$0" });
  const next = model([valued("a1", "int", ["ambiguous"]), valued("a2", "int", ["ambiguous"]), valued("changed", "string"), valued("bag", "int", ["bag"]), d("target"), ref]);
  const report = next.retainValueFilters(old);
  assert.deepEqual(report.retained, []); assert.deepEqual(report.omitted.map(x => x.path), ["removed", "ambiguous", "changed", "bag", "ref"]);
  assert.match(report.omitted[0]!.reason, /removed/); assert.match(report.omitted[1]!.reason, /Ambiguous/);
  assert.match(report.omitted[2]!.reason, /type changed/); assert.match(report.omitted[3]!.reason, /type changed/);
  assert.match(report.omitted[4]!.reason, /instance identities/);
  assert.deepEqual(next.activeFilters(), []);
});

// [utest->req~configuration-reset~1]
test("reload maps inherited recursive projections but rejects a projection whose inheritance changed", () => {
  const declarations = [d("Base", ["Base"], {}, true), d("child", ["Base", "child"], { parent: "Base", super: "Base" }),
    valued("cost", "int", ["Base", "cost"], "Base"), d("Root", ["Root"], { super: "Base" })];
  const old = model(declarations), frontier = row(old, ["Root", "child", "child"]); old.toggle(frontier);
  old.setFilter(row(old, ["Root", "child", "child", "cost"]).key, { min: "5" });
  const next = model(declarations); assert.equal(next.retainValueFilters(old).retained.length, 1);
  assert.equal(next.filter(row(next, ["Root", "child", "child", "cost"]).key).min, "5");
  const changed = model(declarations.map(x => x.uid === "Root" ? d("Root") : x));
  assert.match(changed.retainValueFilters(old).omitted[0]!.reason, /inheritance projection changed/);
});

// [utest->req~matrix-filters~1]
// [utest->req~result-values~1]
test("bitvector rows are numeric with exact unsigned sorting/range filtering and Matrix range bounds accept parseExactBound forms", () => {
  const m = model([valued("code", "bv8"), valued("wide", "bv65"), valued("ratio", "real")], [
    rec([
      element("code$0", { reference: "bv8", value: { type: "bv", width: 8, hex: "0x0a", unsigned: "10" } }),
      element("wide$0", { reference: "bv65", value: { type: "bv", width: 65, hex: "0x1ffffffffffffffff", unsigned: "36893488147419103231" } }),
      element("ratio$0", { reference: "real", value: { type: "real", exact: "1/3" } }),
    ]),
    rec([
      element("code$0", { reference: "bv8", value: { type: "bv", width: 8, hex: "0x02", unsigned: "2" } }),
      element("wide$0", { reference: "bv65", value: { type: "bv", width: 65, hex: "0x1fffffffffffffffe", unsigned: "36893488147419103230" } }),
      element("ratio$0", { reference: "real", value: { type: "real", exact: "5" } }),
    ]),
    rec([
      element("code$0", { reference: "bv8", value: { type: "bv", width: 8, hex: "0xff" } }),
      element("wide$0", { reference: "bv65", value: { type: "bv", width: 65, hex: "0x00000000000000001" } }),
      element("ratio$0", { reference: "real", value: { type: "real", exact: "1/2" } }),
    ]),
  ]);
  const codeRow = row(m, ["code"]), wideRow = row(m, ["wide"]), ratioRow = row(m, ["ratio"]);
  assert.equal(codeRow.numeric, true);
  assert.equal(wideRow.numeric, true);
  assert.deepEqual(m.dataset.records.map(v => m.cell(codeRow, v).text), ["10", "2", "255"]);
  m.sort(codeRow.key, "ascending");
  assert.deepEqual(m.snapshot().variants.map(v => v.ordinal), [2, 1, 3]);
  m.sort(wideRow.key, "descending");
  assert.deepEqual(m.snapshot().variants.map(v => v.ordinal), [1, 2, 3]);
  m.setFilter(codeRow.key, { min: "+05", max: "255." });
  assert.deepEqual(m.snapshot().matching.map(v => v.ordinal), [1, 3]);
  m.clearFilter(codeRow.key);
  // Shared parseExactBound forms: spaced fraction, leading dot, trailing dot, leading '+', leading zero, +Infinity.
  m.setFilter(ratioRow.key, { min: "1 / 3", max: ".5" });
  assert.deepEqual(m.snapshot().matching.map(v => v.ordinal), [1, 3]);
  m.setFilter(ratioRow.key, { min: "+05.", max: "+Infinity" });
  assert.deepEqual(m.snapshot().matching.map(v => v.ordinal), [2]);
});
