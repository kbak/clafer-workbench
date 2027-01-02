import { test } from "node:test";
import assert from "node:assert/strict";
import { Worker } from "node:worker_threads";
import { binary64, compareExact, decimal, rational } from "../src/results/exact.ts";
import { JsonNumber, losslessJson, object } from "../src/results/json.ts";
import { ResultSchema } from "../src/results/schema.ts";
import { ResultDataset } from "../src/results/store.ts";
import type { ResultAssociation } from "../src/results/store.ts";
import type { Declaration, DeclarationShape } from "../src/sessions/contract.ts";
import type { SolutionRecord } from "../src/toolchain/contract.ts";

const association: ResultAssociation = { identity: { runId: "run", documentId: "draft", revision: 2, sourceDigest: "source", toolchainRevision: "pinned" }, closureDigest: "imports" };
function declaration(uid: string, path = [uid], shape: Partial<DeclarationShape> = {}, abstract = false): Declaration {
  return { uid, path, abstract, shape: { parent: null, super: null, cardinality: { min: 1, max: 1 }, groupCardinality: { min: 0, max: -1, keyword: false }, reference: null, wireReference: null, ...shape } };
}
function valued(uid: string, primitive: string): Declaration {
  return declaration(uid, [uid], { reference: { primitive, targets: [], set: true }, wireReference: primitive });
}
function store(declarations: readonly Declaration[]): ResultDataset { return new ResultDataset(association, { declarations, error: null }); }
function element(uid: string, extra: Record<string, unknown> = {}): unknown {
  return { ident: uid.split("$")[0], uid, cardMin: 1, cardMax: 1, elements: [], ...extra };
}
function record(elements: readonly unknown[]): SolutionRecord { return { kind: "instance", json: JSON.stringify({ elements }) }; }
function numberRecord(uid: string, type: string, raw: string): SolutionRecord {
  return { kind: "instance", json: `{"elements":[{"ident":"${uid}","uid":"${uid}$0","cardMin":1,"cardMax":1,"reference":"${type}","value":${raw},"elements":[]}]}` };
}

// [utest->req~result-values~1]
test("lossless JSON retains tokens, Unicode and safe object keys while rejecting malformed tails and duplicate fields", () => {
  const input = '{"n":9007199254740993,"decimal":1.0000000000000000001,"negativeZero":-0.0,"e":2e+400,"s":"é\\n\\\"💻","__proto__":{"ok":true}}';
  const data = object(losslessJson(input));
  assert.equal((data.n as JsonNumber).text, "9007199254740993");
  assert.equal((data.decimal as JsonNumber).text, "1.0000000000000000001");
  assert.equal((data.negativeZero as JsonNumber).text, "-0.0"); assert.equal((data.e as JsonNumber).text, "2e+400");
  assert.equal(data.s, 'é\n"💻'); assert.equal(Object.getPrototypeOf(data), null);
  assert.equal(object(data.__proto__).ok, true); assert.ok(Object.isFrozen(data));
  for (const text of ['{"x":1,"x":2}', '{"x":1,"\\u0078":2}', "{} false", "[] trailing", "01", "1.", "1e", "+1", "NaN", "[1,]", '{"x":}', '{"x" 2}', '"\\q"', '"line\nbreak"', "[true false]", "\u00a0{}", "[".repeat(514) + "]".repeat(514)]) {
    assert.throws(() => losslessJson(text), /Invalid|Duplicate|depth/, text);
  }
  for (const value of [null, true, false, ["one", false, { two: "two" }], { "a\\b": "\t\u0000" }]) {
    assert.equal(JSON.stringify(losslessJson(JSON.stringify(value))), JSON.stringify(value));
  }
});

// [utest->req~result-values~1]
test("exact ordering distinguishes adjacent large integers, fractions, decimals and the binary64 value", () => {
  assert.equal(compareExact(decimal("9007199254740992"), decimal("9007199254740993")), -1);
  assert.equal(compareExact(decimal("-9007199254740992"), decimal("-9007199254740993")), 1);
  assert.equal(compareExact(rational("1/3"), decimal("0.3333333333333333333333333333333333333")), 1);
  assert.equal(compareExact(rational("1/10"), decimal("0.1")), 0);
  assert.equal(compareExact(binary64("0.1"), rational("1/10")), 1, "binary64 0.1 is greater than exact 1/10");
  assert.equal(compareExact(binary64("-0.1"), rational("-1/10")), -1);
  assert.equal(compareExact(decimal("-0.0"), rational("0")), 0);
  assert.equal(compareExact(binary64("5e-324"), rational(`1/${1n << 1074n}`)), 0);
  assert.equal(compareExact(binary64("1.7976931348623157e308"), rational(((2n ** 53n - 1n) * 2n ** 971n).toString())), 0);
  assert.equal(compareExact(decimal("1e10000000000000000000"), decimal("9e9999999999999999999")), 1);
  assert.equal(compareExact(decimal("100e-10000000000000000000"), decimal("1e-9999999999999999998")), 0);
  assert.throws(() => rational("1/0")); assert.throws(() => binary64("1e400"));
  for (const text of ["", "1e", "01", "+1", "Infinity"]) assert.throws(() => decimal(text));
});

// [utest->req~result-values~1]
test("exact comparison agrees with an independent fixed-scale integer oracle and cross-products", () => {
  // Small exhaustive grids cover signs, zeros, exponent alignment and fraction denominators.
  // The oracle expands powers; production instead compares digit lengths to avoid huge powers.
  for (let n = -11; n <= 11; n++) for (let m = -7; m <= 7; m++) for (let e = -3; e <= 3; e++) {
    const left = BigInt(n) * 10n ** BigInt(e + 3), right = BigInt(m) * 1000n;
    const expected = left < right ? -1 : left > right ? 1 : 0;
    const a = decimal(`${n}e${e}`), b = decimal(String(m));
    assert.equal(compareExact(a, b), expected); assert.equal(compareExact(b, a), expected === 0 ? 0 : -expected);
  }
  for (let a = -9; a <= 9; a++) for (let b = 1; b <= 9; b++) for (let c = -5; c <= 5; c++) {
    const left = BigInt(a * 7), right = BigInt(c * b);
    assert.equal(compareExact(rational(`${a}/${b}`), rational(`${c}/7`)), left < right ? -1 : left > right ? 1 : 0);
  }
});

// [utest->req~result-schema~1]
// [utest->req~result-store~1]
test("inheritance projects repeated instances without collapsing declaration, containment or concrete identity", () => {
  const declarations = [declaration("Base", ["Base"], {}, true), declaration("value", ["Base", "value"], {
    parent: "Base", reference: { primitive: "int", targets: [], set: true }, wireReference: "int" }),
  declaration("Item", ["Item"], { super: "Base", cardinality: { min: 2, max: 2 } }),
  declaration("ref", ["ref"], { reference: { primitive: null, targets: ["Base"], set: true }, wireReference: "Base" })];
  const data = store(declarations);
  const raw = record([element("ref$0", { reference: "Base", value: "Item$2" }), ...[1, 2].map(n => element(`Item$${n}`, {
    super: "Base", cardMin: 2, cardMax: 2, elements: [element(`value$${n}`, { reference: "int", value: n })] }))]);
  const variant = data.append(association, [raw])[0]!, state = variant.states[0]!;
  assert.equal(state.nodes.length, 5); assert.equal(state.occurrences(["Item", "value"]).length, 2);
  assert.deepEqual(state.occurrences(["Item", "value"]).map(n => n.concretePath), [["Item$1", "value$1"], ["Item$2", "value$2"]]);
  assert.deepEqual(data.schema.declaration("value").path, ["Base", "value"]);
  assert.deepEqual(state.node("ref$0")!.value, { kind: "reference", target: "Item$2" });
  assert.equal(variant.record.json, raw.json); assert.equal(data.exportRecords("working")[0]!.json, raw.json);
  assert.ok(Object.isFrozen(data.schema.declaration("value").shape.reference!.targets));
  assert.ok(Object.isFrozen(state.nodes)); assert.ok(Object.isFrozen(state.node("Item$1")!.concretePath));
  // Caller-owned input is not retained as mutable metadata.
  (declarations[0]!.path as string[])[0] = "changed";
  assert.deepEqual(data.schema.declaration("Base").path, ["Base"]);
});

// [utest->req~result-schema~1]
test("schema interpretation rejects missing shape, ambiguous IDs, cycles, unknown paths and incompatible references", () => {
  assert.throws(() => store([{ uid: "A", path: ["A"], abstract: false }]), /shape/);
  for (const invalid of [
    [declaration("A"), declaration("A")], [declaration("A$1")],
    [declaration("A", ["A"], { parent: "A" })], [declaration("A", ["A"], { super: "A" })],
    [declaration("A", ["A"], { parent: "missing" })], [declaration("A", ["wrong", "A"])],
    [declaration("A", ["A"], { cardinality: { min: 2, max: 1 } })],
    [declaration("A", ["A"], { wireReference: "int" })],
    [declaration("A", ["A"], { reference: { primitive: "string", targets: [], set: true }, wireReference: "int" })],
  ]) assert.throws(() => new ResultSchema(invalid));
  const data = store([declaration("A"), declaration("B"), declaration("ref", ["ref"], { reference: { primitive: null, targets: ["A"], set: true }, wireReference: "A" })]);
  for (const nodes of [
    [element("Unknown$0")], [element("A$0", { elements: [element("B$0")] })],
    [element("A$0"), element("A$0")], [element("A$0", { ident: "B" })], [element("A$0", { cardMax: 2 })],
    [element("ref$0", { reference: "A", value: "A$missing" })],
    [element("B$0"), element("ref$0", { reference: "A", value: "B$0" })],
  ]) assert.throws(() => data.append(association, [record(nodes)]));
  assert.equal(data.records.length, 0);
});

// [utest->req~result-schema~1]
test("compact inheritance chains and inherited-child fanout reject within bounded work", async () => {
  const chain = Array.from({ length: 1500 }, (_, i) => declaration(`D${i}`, [`D${i}`], { super: i ? `D${i - 1}` : null }, true));
  const fanout = [declaration("Base", ["Base"], {}, true),
    ...Array.from({ length: 1000 }, (_, i) => declaration(`child${i}`, ["Base", `child${i}`], { parent: "Base" })),
    ...Array.from({ length: 1000 }, (_, i) => declaration(`Item${i}`, [`Item${i}`], { super: "Base" }))];
  for (const declarations of [chain, fanout]) {
    // Run adversarial metadata in a disposable worker so a regression cannot
    // hang or exhaust the test runner itself.
    const worker = new Worker(`
      const { parentPort, workerData } = require('node:worker_threads');
      import(workerData.module).then(({ ResultSchema }) => {
        try { new ResultSchema(workerData.declarations); parentPort.postMessage(null); }
        catch (error) { parentPort.postMessage(error.message); }
      });
    `, { eval: true, workerData: { module: new URL("../src/results/schema.ts", import.meta.url).href, declarations },
      resourceLimits: { maxOldGenerationSizeMb: 128 } });
    try {
      const error = await new Promise<string>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("Schema validation exceeded its deadline")), 5000);
        worker.once("message", (message: string) => { clearTimeout(timer); resolve(message); });
        worker.once("error", error => { clearTimeout(timer); reject(error); });
      });
      assert.match(error, /Declaration expansion exceeds.*relationship limit/);
    } finally { await worker.terminate(); }
  }
});

// [utest->req~result-schema~1]
// [utest->req~matrix-rows~1]
test("bounded schema expansion preserves large flat models and direct-before-inherited order", () => {
  const flat = Array.from({ length: 5000 }, (_, i) => declaration(`D${i}`));
  assert.deepEqual(new ResultSchema(flat).children(null).map(d => d.uid), flat.map(d => d.uid));
  const chain = Array.from({ length: 1000 }, (_, i) => declaration(`D${i}`, [`D${i}`], { super: i ? `D${i - 1}` : null }, true));
  assert.deepEqual(new ResultSchema(chain).lineage("D999").map(d => d.uid), chain.map(d => d.uid).reverse());
  const schema = new ResultSchema([
    declaration("baseChild", ["Base", "baseChild"], { parent: "Base" }),
    declaration("Base", ["Base"], {}, true), declaration("Item", ["Item"], { super: "Base" }),
    declaration("ownChild", ["Item", "ownChild"], { parent: "Item" }),
  ]);
  assert.deepEqual(schema.children("Item").map(d => d.uid), ["ownChild", "baseChild"]);
  assert.deepEqual(schema.project(["Item", "baseChild"]).map(d => d.uid), ["Item", "baseChild"]);
});

// [utest->req~result-values~1]
test("all native typed value encodings survive inspection, including unavailable inherited references", () => {
  const cases: [string, string, string, string?][] = [
    ["int", "9007199254740993", "number"], ["decimal", "1.0000000000000000001", "number"],
    ["decimal", '"0.1"', "number", "0.1"], ["decimal", '"-2.50"', "number", "-2.50"],
    ["decimal", '"1.0000000000000000001"', "number", "1.0000000000000000001"],
    ["double", "-0.0", "number"],
    ["real", '{"type":"real","exact":"1/3"}', "number", "1/3"], ["real", '{"type":"real","exact":"(root-obj (+ (^ x 2) (- 2)) 2)"}', "algebraic"],
    ["string", '"<b>\\n😀;a"', "string"], ["double", '{"type":"double","value":"NaN"}', "double-special"],
    ["double", '{"type":"double","value":"-Infinity"}', "double-special"], ["double", '{"type":"double","value":"Infinity"}', "double-special"],
    ["bv65", '{"type":"bv","width":65,"hex":"0x1ffffffffffffffff","unsigned":"36893488147419103231"}', "bitvector"],
  ];
  for (const [type, raw, kind, expectedText] of cases) {
    const data = store([valued("value", type)]), input = numberRecord("value", type, raw);
    const node = data.append(association, [input])[0]!.states[0]!.nodes[0]!;
    assert.equal(node.value.kind, kind); assert.equal(data.exportRecords("retained")[0]!.json, input.json);
    if (node.value.kind === "number") assert.equal(node.value.text, expectedText ?? raw);
    if (node.value.kind === "bitvector") assert.equal(node.value.unsigned, "36893488147419103231");
  }
  const chocoAndZ3 = store([valued("value", "decimal")]);
  const [quoted, numeric] = chocoAndZ3.append(association, [numberRecord("value", "decimal", '"0.1"'), numberRecord("value", "decimal", "0.1")]);
  const qv = quoted!.states[0]!.nodes[0]!.value, nv = numeric!.states[0]!.nodes[0]!.value;
  assert.equal(qv.kind, "number"); assert.equal(nv.kind, "number");
  if (qv.kind === "number" && nv.kind === "number") {
    assert.equal(compareExact(qv.exact, nv.exact), 0);
    assert.equal(compareExact(qv.exact, rational("1/10")), 0);
  }
  const base = valued("Base", "int"), inherited = store([{ ...base, abstract: true }, declaration("Thing", ["Thing"], { super: "Base" })]);
  const inheritedNodes = inherited.append(association, [record([element("Thing$0", { super: "Base", value: 2 })]), record([element("Thing$0", { super: "Base" })])]);
  assert.equal(inheritedNodes[0]!.states[0]!.nodes[0]!.value.kind, "number");
  assert.deepEqual(inheritedNodes[1]!.states[0]!.nodes[0]!.value, { kind: "unavailable" });
  const decBase = valued("Base", "decimal"), inheritedDec = store([{ ...decBase, abstract: true }, declaration("Thing", ["Thing"], { super: "Base" })]);
  const decNode = inheritedDec.append(association, [record([element("Thing$0", { super: "Base", value: "-0.25" })])])[0]!.states[0]!.nodes[0]!;
  assert.equal(decNode.value.kind, "number");
  if (decNode.value.kind === "number") { assert.equal(decNode.value.text, "-0.25"); assert.equal(compareExact(decNode.value.exact, rational("-1/4")), 0); }
  for (const [type, raw] of [
    ["real", '{"type":"real","exact":"1/0"}'], ["int", "1.1"], ["int", '"1"'], ["double", '"0.1"'], ["string", "1"],
    ["decimal", '""'], ["decimal", '" 0.1"'], ["decimal", '"0.1 "'], ["decimal", '"+0.1"'], ["decimal", '"01"'],
    ["decimal", '".5"'], ["decimal", '"1."'], ["decimal", '"NaN"'], ["decimal", '"Infinity"'], ["decimal", '"1/2"'],
    ["decimal", "true"], ["decimal", '{"type":"decimal","value":"0.1"}'],
    ["double", '{"type":"double","value":"0.1"}'], ["real", '{"type":"real","exact":"(root-obj (x)"}'],
    ["bv8", '{"type":"bv","width":8,"hex":"0xff","unsigned":"256"}'],
    ["bv8", '{"type":"bv","width":9,"hex":"0x1ff","unsigned":"511"}'],
  ]) {
    const target = store([valued("value", type!)]);
    assert.throws(() => target.append(association, [numberRecord("value", type!, raw!)]), /Invalid|Expected|denominator|Malformed/, `${type}:${raw}`);
    assert.equal(target.records.length, 0);
  }
});

// [utest->req~result-store~1]
// [utest->req~result-values~1]
test("batch append is atomic and keeps stable IDs, raw records and working membership across removal/undo", () => {
  const data = store([valued("value", "int")]), one = numberRecord("value", "int", "9007199254740992"), two = numberRecord("value", "int", "9007199254740993");
  const a = data.append(association, [one])[0]!;
  const retained = data.records;
  assert.throws(() => data.append(association, [two, { ...two, json: two.json + " tail" }]));
  assert.equal(data.records, retained, "failure must not even publish a partial snapshot");
  const sparse: SolutionRecord[] = new Array(2); sparse[0] = two;
  assert.throws(() => data.append(association, sparse), /Invalid result record/);
  assert.throws(() => data.append(association, [two, record([element("unknown$0")])]), /Unknown declaration/);
  assert.equal(data.records, retained);
  const b = data.append(association, [two])[0]!; assert.equal(b.ordinal, 2); assert.notEqual(a.id, b.id);
  assert.equal(data.remove(a.id), true); assert.equal(data.remove(a.id), false);
  assert.deepEqual(data.working().map(v => v.id), [b.id]); assert.deepEqual(data.exportRecords("working"), [two]);
  assert.deepEqual(data.exportRecords("retained"), [one, two]);
  assert.equal(data.undo(), a.id); assert.deepEqual(data.working().map(v => v.id), [a.id, b.id]); assert.equal(data.undo(), null);
  assert.throws(() => data.remove("foreign"));
  for (const [field, value] of Object.entries({ runId: "other", documentId: "reference", revision: 3, sourceDigest: "other", toolchainRevision: "other" })) {
    assert.throws(() => data.append({ ...association, identity: { ...association.identity, [field]: value } }, [two]), /different/);
  }
  assert.throws(() => data.append({ ...association, closureDigest: "foreign-imports" }, [two]), /different/);
  assert.equal(data.records.length, 2);
});

// [utest->req~result-store~1]
test("trace records retain all states and loop identity; references cannot leak between states", () => {
  const data = store([declaration("A"), declaration("ref", ["ref"], { reference: { primitive: null, targets: ["A"], set: true }, wireReference: "A" })]);
  const state = { elements: [element("A$0"), element("ref$0", { reference: "A", value: "A$0" })] };
  const input: SolutionRecord = { kind: "trace", json: JSON.stringify({ states: [state, state, { elements: [] }], loop: 1 }) };
  const trace = data.append(association, [input])[0]!;
  assert.equal(data.records.length, 1); assert.equal(trace.states.length, 3); assert.equal(trace.loop, 1);
  assert.notEqual(trace.states[0]!.node("A$0"), trace.states[1]!.node("A$0")); assert.equal(trace.record.json, input.json);
  for (const invalid of [{ states: [], loop: 0 }, { states: [state], loop: 1 }, { states: [state], loop: -1 },
    { states: [state, { elements: [element("ref$0", { reference: "A", value: "A$0" })] }], loop: 0 }]) {
    assert.throws(() => data.append(association, [{ kind: "trace", json: JSON.stringify(invalid) }]));
  }
  assert.equal(data.records.length, 1);
});

// [utest->req~result-schema~1]
// [utest->req~result-store~1]
test("large datasets, segmented paths and deep containment retain every record and declaration", () => {
  const declarations: Declaration[] = [declaration("a__b", ["a__b"]), declaration("a", ["a"]), declaration("b", ["a", "b"], { parent: "a" })];
  for (let n = 0; n < 500; n++) declarations.push(declaration(`feature${n}`));
  for (let n = 0; n < 12; n++) declarations.push(declaration(`depth${n}`, Array.from({ length: n + 1 }, (_, i) => `depth${i}`), { parent: n === 0 ? null : `depth${n - 1}` }));
  const data = store(declarations);
  let nested: unknown[] = [];
  for (let n = 11; n >= 0; n--) nested = [element(`depth${n}$0`, { elements: nested })];
  const deep = data.append(association, [record(nested)])[0]!;
  assert.equal(deep.states[0]!.nodes.at(-1)!.projectionPath.length, 12);
  assert.notDeepEqual(data.schema.declaration("a__b").path, data.schema.declaration("b").path);
  const values = Array.from({ length: 10_000 }, () => record([element("feature0$0")]));
  data.append(association, values);
  assert.equal(data.working().length, 10_001); assert.equal(data.exportRecords("working").length, 10_001);
  assert.equal(new Set(data.records.map(v => v.id)).size, 10_001);
});

// [utest->req~result-schema~1]
// [utest->req~result-store~1]
test("finite records of a recursive declaration graph project each occurrence without expanding an infinite schema", () => {
  const data = store([declaration("Node", ["Node"], {}, true), declaration("child", ["Node", "child"], { parent: "Node", super: "Node" }),
    declaration("Root", ["Root"], { super: "Node" })]);
  const input = record([element("Root$0", { super: "Node", elements: [element("child$0", { super: "Node", elements: [element("child$1", { super: "Node" })] })] })]);
  const variant = data.append(association, [input])[0]!;
  assert.deepEqual(variant.states[0]!.node("child$1")!.projectionPath, ["Root", "child", "child"]);
  assert.deepEqual(data.schema.project(["Root", "child", "child"]).map(d => d.path), [["Root"], ["Node", "child"], ["Node", "child"]]);
  assert.equal(data.schema.children("child")[0]!.uid, "child");
  assert.equal(variant.states[0]!.occurrences(["Root", "child", "child"]).length, 1);
});

// [utest->req~result-schema~1]
// [utest->req~result-values~1]
test("JSON formatVersion 2 resolves declarationUid with opaque uids, finite double objects and bv omitting unsigned while rejecting invalid v2 nodes", () => {
  const declarations: Declaration[] = [
    declaration("Item"),
    declaration("cost", ["Item", "cost"], { parent: "Item", reference: { primitive: "real", targets: [], set: true }, wireReference: "real" }),
    declaration("code", ["Item", "code"], { parent: "Item", reference: { primitive: "bv8", targets: [], set: true }, wireReference: "bv8" }),
    declaration("ratio", ["Item", "ratio"], { parent: "Item", reference: { primitive: "double", targets: [], set: true }, wireReference: "double" }),
  ];
  const data = store(declarations);
  const v2: SolutionRecord = {
    kind: "instance",
    json: JSON.stringify({
      formatVersion: 2,
      elements: [{
        uid: "Item#opaque",
        declarationUid: "Item",
        elements: [
          { uid: "Item__cost", declarationUid: "cost", value: { type: "real", exact: "7/2" }, elements: [] },
          { uid: "Item__code", declarationUid: "code", value: { type: "bv", width: 8, hex: "0x0f" }, elements: [] },
          { uid: "Item__ratio", declarationUid: "ratio", value: { type: "double", value: 1.5 }, elements: [] },
        ],
      }],
    }),
  };
  const added = data.append(association, [v2])[0]!.states[0]!;
  assert.equal(added.node("Item__cost")!.declarationUid, "cost");
  assert.deepEqual(added.node("Item__code")!.value, { kind: "bitvector", width: 8, hex: "0x0f", unsigned: "15" });
  const ratioVal = added.node("Item__ratio")!.value;
  assert.equal(ratioVal.kind, "number");
  if (ratioVal.kind === "number") {
    assert.equal(ratioVal.type, "double");
    assert.equal(ratioVal.text, "1.5");
    assert.equal(compareExact(ratioVal.exact, rational("3/2")), 0);
  }
  // Reject missing declarationUid in formatVersion 2, unsupported formatVersion, mismatched optional metadata, and invalid bv hex.
  for (const bad of [
    { formatVersion: 2, elements: [{ uid: "Item$0", elements: [] }] },
    { formatVersion: 3, elements: [] },
    { formatVersion: 2, elements: [{ uid: "Item#1", declarationUid: "Item", ident: "Wrong", elements: [] }] },
    { formatVersion: 2, elements: [{ uid: "Item#1", declarationUid: "Item", elements: [{ uid: "c", declarationUid: "code", value: { type: "bv", width: 8, hex: "0xf" }, elements: [] }] }] },
    { formatVersion: 2, elements: [{ uid: "Item#1", declarationUid: "Item", elements: [{ uid: "r", declarationUid: "ratio", value: { type: "double", value: "1.5" }, elements: [] }] }] },
  ]) {
    assert.throws(() => data.append(association, [{ kind: "instance", json: JSON.stringify(bad) }]));
  }
  assert.equal(data.records.length, 1);
});
