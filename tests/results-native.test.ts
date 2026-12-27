import { test } from "node:test";
import assert from "node:assert/strict";
import { ClaferToolchain, installationFromRoot } from "../server/toolchain.ts";
import { renderSolution } from "../server/solution-view.ts";
import { ResultDataset } from "../src/results/store.ts";
import { MatrixModel } from "../src/results/matrix.ts";
import { objectiveValue } from "../src/results/objectives.ts";
import { savedData } from "../src/results/saved-data.ts";
import { compareExact, decimal, rational } from "../src/results/exact.ts";
import { readSolutions } from "../src/toolchain/protocol.ts";
import type { SolveResult, SourceDocument } from "../src/toolchain/contract.ts";
const root = process.env.CLAFER_TOOLCHAIN_ROOT;
if (!root) throw new Error("Prepare the pinned native toolchain before integration tests");
const installation = installationFromRoot(root);
const toolchain = new ClaferToolchain(installation);
const source = (text: string): SourceDocument => ({ documentId: "draft", revision: 1, entry: "model.cfr", files: { "model.cfr": text } });
function dataset(result: SolveResult): ResultDataset {
  assert.equal(result.process.code, 0, result.process.stderr); assert.ok(result.records.length, result.process.stdout);
  assert.ok(result.closure); assert.ok(result.declarations); assert.equal(result.declarations.error, null);
  const association = { identity: result.identity, closureDigest: result.closure.digest };
  const data = new ResultDataset(association, result.declarations); data.append(association, result.records); return data;
}

for (const backend of ["choco", "alloy", "z3"] as const) {
  // [utest->req~result-schema~1]
  // [utest->req~result-store~1]
  test(`${backend}: native inheritance, repeated instances and concrete references share the captured schema`, async () => {
    const result = await toolchain.solve(source("abstract Base\n  value -> int = 2\nItem : Base 2\nref -> Base\n"), { backend, tool: "ide", limit: 1, scope: 3 });
    const data = dataset(result), state = data.records[0]!.states[0]!;
    const base = data.schema.declarations.find(d => d.path.join("/") === "Base")!;
    const item = data.schema.declarations.find(d => d.path.join("/") === "Item")!;
    const value = data.schema.declarations.find(d => d.path.join("/") === "Base/value")!;
    assert.equal(item.shape.super, base.uid); assert.deepEqual(item.shape.cardinality, { min: 2, max: 2 });
    assert.equal(value.shape.parent, base.uid); assert.equal(value.shape.reference!.primitive, "int");
    const occurrences = state.occurrences([item.uid, value.uid]); assert.equal(occurrences.length, 2);
    assert.equal(new Set(occurrences.map(n => n.id)).size, 2); assert.equal(new Set(occurrences.map(n => n.parent)).size, 2);
    for (const node of occurrences) { assert.equal(node.value.kind, "number"); if (node.value.kind === "number") assert.equal(compareExact(node.value.exact, decimal("2")), 0); }
    const ref = state.nodes.find(n => n.value.kind === "reference")!;
    assert.equal(ref.value.kind, "reference"); if (ref.value.kind === "reference") assert.equal(state.node(ref.value.target)!.declarationUid, item.uid);
    assert.deepEqual(data.exportRecords("retained"), result.records);
  });
}

// [utest->req~result-values~1]
test("native Z3 exact integers, reals, decimals, doubles, strings and bitvectors survive typed interpretation", async () => {
  const result = await toolchain.solve(source('whole -> int = 9007199254740993\nratio -> real\n[ ratio * 3 = 1 ]\nd -> double = 1.0e-1\nx -> decimal = 0.1\ns -> string = "text"\nbits -> bv8 = 0xff\n'), { backend: "z3", tool: "ide", limit: 1 });
  const data = dataset(result), nodes = data.records[0]!.states[0]!.nodes;
  const value = (name: string) => nodes.find(n => data.schema.declaration(n.declarationUid).path[0] === name)!.value;
  const whole = value("whole"), ratio = value("ratio"), d = value("d"), x = value("x");
  assert.equal(whole.kind, "number"); if (whole.kind === "number") assert.equal(whole.text, "9007199254740993");
  assert.equal(ratio.kind, "number"); if (ratio.kind === "number") assert.equal(compareExact(ratio.exact, rational("1/3")), 0);
  assert.equal(d.kind, "number"); assert.equal(x.kind, "number");
  if (d.kind === "number" && x.kind === "number") assert.equal(compareExact(d.exact, x.exact), 1);
  assert.deepEqual(value("s"), { kind: "string", text: "text" });
  assert.deepEqual(value("bits"), { kind: "bitvector", width: 8, hex: "0xff", unsigned: "255" });
  assert.deepEqual(data.exportRecords("working"), result.records);
});

// [utest->req~result-values~1]
// [utest->req~matrix-filters~1]
// [utest->req~objective-values~1]
test("native Choco quoted decimals and Z3 numeric decimals agree across store, matrix, import, objectives and solution views", async () => {
  const model = source("abstract Weight -> decimal\nx : Weight\n[ x = -2.5 || x = 0.1 || x = 1.25 ]\ny -> decimal = 0.1\n<< min x >>\n<< max x >>\n");
  const chocoResult = await toolchain.solve(model, { backend: "choco", tool: "optimize", limit: 10 });
  const z3Result = await toolchain.solve(model, { backend: "z3", tool: "optimize", limit: 10 });
  // Confirm the native wire divergence itself: Choco quotes decimals while Z3 writes JSON numbers.
  assert.match(chocoResult.records[0]!.json, /"value":"-?[0-9]+(?:\.[0-9]+)?"/u);
  assert.match(z3Result.records[0]!.json, /"value":-?[0-9]+(?:\.[0-9]+)?/u);
  const choco = dataset(chocoResult), z3 = dataset(z3Result);
  assert.equal(choco.records.length, 3); assert.equal(z3.records.length, 3);
  const objective = chocoResult.declarations!.objectives![0]!;
  const sortedValues = (data: ResultDataset) => {
    const matrix = new MatrixModel(data, [objective]);
    const row = matrix.snapshot().rows.find(r => r.declaration.path[0] === "x")!;
    matrix.sort(row.key, "ascending");
    const all = matrix.snapshot().matching.map(v => matrix.cell(row, v).text);
    matrix.setFilter(row.key, { min: "0", max: "1" });
    const filtered = matrix.snapshot().matching.map(v => matrix.cell(row, v).text);
    const goals = data.records.map(v => {
      const val = objectiveValue(data, v, objective);
      assert.equal(val.kind, "number");
      return val.kind === "number" ? val.text : "";
    }).sort((a, b) => compareExact(decimal(a), decimal(b)));
    return { all, filtered, goals };
  };
  const chocoView = sortedValues(choco), z3View = sortedValues(z3);
  assert.deepEqual(chocoView.all, ["-2.5", "0.1", "1.25"]);
  assert.deepEqual(chocoView, z3View);
  assert.deepEqual(choco.exportRecords("retained"), chocoResult.records);
  // Saved-data round trip preserves Choco's quoted records and atomically rejects malformed quoted decimals.
  const exported = choco.exportRecords("retained").map(r => r.json).join("\n");
  const reimported = new ResultDataset(choco.association, chocoResult.declarations!);
  reimported.append(choco.association, savedData(exported));
  assert.deepEqual(reimported.exportRecords("retained"), chocoResult.records);
  const corrupt = chocoResult.records[0]!.json.replace(/"value":"([^"]+)"/u, '"value":"not-a-decimal"');
  assert.throws(() => reimported.append(choco.association, savedData(corrupt)), /Invalid exact decimal/);
  assert.equal(reimported.records.length, 3);
  // Native SolutionView accepts Choco decimal records without error.
  const rendered = await renderSolution(installation, {
    association: choco.association,
    declarations: chocoResult.declarations!,
    backend: "choco",
    ordinal: 1,
    record: chocoResult.records[0]!,
    previous: null,
  });
  assert.match(rendered.full.text, /y\$\d+ -> 0\.1/u);
  assert.ok(rendered.full.svg);
});

// [utest->req~result-schema~1]
// [utest->req~result-values~1]
test("native inherited and union references retain omitted annotations and unavailable values", async () => {
  const inherited = dataset(await toolchain.solve(source("abstract Base -> int\nThing : Base = 2\n"), { backend: "choco", tool: "ide", limit: 1 }));
  const node = inherited.records[0]!.states[0]!.nodes[0]!;
  assert.equal(inherited.schema.declaration(node.declarationUid).shape.wireReference, null);
  assert.equal(inherited.schema.reference(node.declarationUid)!.primitive, "int");
  assert.equal(node.value.kind, "number");
  const union = dataset(await toolchain.solve(source("A\nB\nref -> A ++ B\n"), { backend: "choco", tool: "ide", limit: 1 }));
  const ref = union.schema.declarations.find(d => d.path[0] === "ref")!;
  assert.equal(ref.shape.wireReference, null); assert.deepEqual(ref.shape.reference!.targets, ["A", "B"]);
  assert.deepEqual(union.records[0]!.states[0]!.nodes.find(n => n.declarationUid === ref.uid)!.value, { kind: "unavailable" });
});

// [utest->req~result-store~1]
test("native temporal results preserve every state and the zero-based loop without splitting variants", async () => {
  const result = await toolchain.solve(source("Machine\n  xor mode\n    initial idle\n    active\n  [ mode.idle --> mode.active ]\n"), { backend: "auto", tool: "ide", limit: 1, traceLength: 3 });
  const data = dataset(result), native = JSON.parse(result.records[0]!.json) as { states: unknown[]; loop: number };
  assert.equal(data.records.length, 1); assert.equal(data.records[0]!.record.kind, "trace");
  assert.equal(data.records[0]!.states.length, native.states.length); assert.ok(native.states.length > 1);
  assert.equal(data.records[0]!.loop, native.loop); assert.deepEqual(data.exportRecords("retained"), result.records);
  assert.deepEqual(data.schema.declarations.find(d => d.path.at(-1) === "mode")!.shape.groupCardinality, { min: 1, max: 1, keyword: true });
});

// [utest->req~result-schema~1]
test("session schemas bind to captured imports and support nested inheritance projections", async t => {
  const input = { ...source("//# OPTIONS --import=base.cfr\nOne : P\nTwo : P\n"), files: {
    "model.cfr": "//# OPTIONS --import=base.cfr\nOne : P\nTwo : P\n",
    "base.cfr": "abstract P\n  abstract Child\n    attr -> int\n  leaf : Child 2\n",
  } };
  const session = (await toolchain.openSession(input, { backend: "choco", tool: "ide", limit: 1, scope: 5 })).session!;
  t.after(() => session.terminate()); input.files["base.cfr"] = "abstract Changed\n";
  const reply = await session.started; assert.equal(reply.end, "ready", reply.stderr);
  const association = { identity: session.identity, closureDigest: session.closure.digest };
  const data = new ResultDataset(association, session.declarations); data.append(association, readSolutions(reply.stdout).records);
  const state = data.records[0]!.states[0]!;
  const uid = (path: string) => data.schema.declarations.find(d => d.path.join("/") === path)!.uid;
  for (const top of ["One", "Two"]) {
    const nodes = state.occurrences([uid(top), uid("P/leaf"), uid("P/Child/attr")]);
    assert.equal(nodes.length, 2); assert.equal(nodes[0]!.concretePath.length, 3);
  }
  assert.equal(new Set(state.nodes.map(n => n.id)).size, state.nodes.length);
  assert.ok(session.closure.files.some(file => file.text.includes("abstract P")));
  assert.ok(Object.isFrozen(session.declarations.declarations[0]!.shape!.cardinality));
});

// [utest->req~matrix-rows~1]
test("matrix quality visibility receives the exact native compiler objective-attribute list", async () => {
  const input = source("abstract Item\n  cost -> int = 1\npart : Item\nprice -> int = 2\ntotal_cost -> int = 3\n<< min total_cost >>\n");
  const compiled = await toolchain.compile(input, "json");
  assert.equal(compiled.process.code, 0, compiled.process.stderr);
  const expected = JSON.parse(compiled.artifact!).objectives._attributes;
  assert.deepEqual(expected, ["cost", "price", "total_cost"]);
  const solved = await toolchain.solve(input, { tool: "optimize", backend: "choco", limit: 1, scope: 1 });
  const data = dataset(solved);
  assert.deepEqual(data.qualityAttributes, expected); assert.ok(Object.isFrozen(data.qualityAttributes));
});

// [utest->req~native-commands~1]
test("matrix configuration uses native temporal classification for static and imported temporal Auto models", async t => {
  for (const temporal of [false, true]) {
    const input: SourceDocument = { ...source("//# OPTIONS --import=base.cfr\n"), files: { "model.cfr": "//# OPTIONS --import=base.cfr\n", "base.cfr": temporal ? "initial Feature\n" : "Feature ?\n" } };
    const result = await toolchain.solve(input, { backend: "auto", tool: "configure", limit: 3 });
    const data = dataset(result); assert.equal(result.declarations!.temporal, temporal);
    if (temporal) assert.ok(data.records.every(v => v.states.length === 1)); else assert.equal(data.records.length, 2);
    const opened = await toolchain.openSession(input, { backend: "auto", tool: "configure", limit: 1 });
    assert.ok(opened.session); t.after(() => opened.session!.terminate());
    assert.equal((await opened.session.started).end, "ready"); assert.equal(opened.session.declarations.temporal, temporal);
  }
});
