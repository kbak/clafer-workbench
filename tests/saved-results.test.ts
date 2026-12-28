import { test } from "node:test";
import { Worker } from "node:worker_threads";
import assert from "node:assert/strict";
import type { DeclarationMetadata } from "../src/sessions/contract.ts";
import type { RunIdentity, SolutionRecord, SourceClosure } from "../src/toolchain/contract.ts";
import { TOOLCHAIN } from "../src/toolchain/contract.ts";
import { defaults } from "../src/toolchain/commands.ts";
import { compareExact, decimal } from "../src/results/exact.ts";
import { ResultSchema } from "../src/results/schema.ts";
import { ResultDataset } from "../src/results/store.ts";
import { MatrixModel } from "../src/results/matrix.ts";
import { AnalysisSelection } from "../src/results/selection.ts";
import { savedData } from "../src/results/saved-data.ts";
import { decodeSavedRun, encodeSavedRun, SAVED_RUN_FORMAT, SAVED_RUN_VERSION } from "../src/results/saved-run.ts";
import type { SavedRunBundle } from "../src/results/saved-run.ts";
import { Workspace } from "../src/workspace/workspace.ts";
import { analysisRecords } from "../src/results/analysis.ts";

const group = { min: 0, max: -1, keyword: false };
const card = (min = 1, max = 1) => ({ min, max });
const identity: RunIdentity = {
  runId: "run-saved-1",
  documentId: "doc-1",
  revision: 2,
  sourceDigest: "sha256:source",
  toolchainRevision: TOOLCHAIN.revision,
};
const closure: SourceClosure = {
  inputDigest: "sha256:source",
  digest: "sha256:closure",
  entry: "model.cfr",
  files: [{ id: "model.cfr", path: "model.cfr", text: "Item *\n  cost -> int\n" }],
};
const association = { identity, closureDigest: closure.digest };

const multiTypeMetadata: DeclarationMetadata = {
  error: null,
  temporal: false,
  qualityAttributes: ["cost"],
  objectives: [],
  declarations: [
    { uid: "Base", abstract: true, path: ["Base"], shape: { parent: null, super: null, cardinality: card(0, -1), groupCardinality: group, reference: null, wireReference: null } },
    { uid: "cost", abstract: false, path: ["Base", "cost"], shape: { parent: "Base", super: null, cardinality: card(), groupCardinality: group, reference: { primitive: "int", targets: [], set: false }, wireReference: "int" } },
    { uid: "Target", abstract: false, path: ["Target"], shape: { parent: null, super: null, cardinality: card(0, -1), groupCardinality: group, reference: null, wireReference: null } },
    { uid: "Item", abstract: false, path: ["Item"], shape: { parent: null, super: "Base", cardinality: card(0, -1), groupCardinality: group, reference: null, wireReference: null } },
    { uid: "link", abstract: false, path: ["Item", "link"], shape: { parent: "Item", super: null, cardinality: card(0, 1), groupCardinality: group, reference: { primitive: null, targets: ["Target"], set: false }, wireReference: "Target" } },
    { uid: "dec", abstract: false, path: ["Item", "dec"], shape: { parent: "Item", super: null, cardinality: card(0, 1), groupCardinality: group, reference: { primitive: "decimal", targets: [], set: false }, wireReference: "decimal" } },
    { uid: "rat", abstract: false, path: ["Item", "rat"], shape: { parent: "Item", super: null, cardinality: card(0, 1), groupCardinality: group, reference: { primitive: "real", targets: [], set: false }, wireReference: "real" } },
    { uid: "dbl", abstract: false, path: ["Item", "dbl"], shape: { parent: "Item", super: null, cardinality: card(0, 1), groupCardinality: group, reference: { primitive: "double", targets: [], set: false }, wireReference: "double" } },
    { uid: "label", abstract: false, path: ["Item", "label"], shape: { parent: "Item", super: null, cardinality: card(0, 1), groupCardinality: group, reference: { primitive: "string", targets: [], set: false }, wireReference: "string" } },
    { uid: "bits", abstract: false, path: ["Item", "bits"], shape: { parent: "Item", super: null, cardinality: card(0, 1), groupCardinality: group, reference: { primitive: "bv8", targets: [], set: false }, wireReference: "bv8" } },
    { uid: "flag", abstract: false, path: ["Item", "flag"], shape: { parent: "Item", super: null, cardinality: card(0, 1), groupCardinality: group, reference: null, wireReference: null } },
  ],
};

function makeItemRecord(costToken: string, withFlag = false, extraId = "0"): SolutionRecord {
  const flagJson = withFlag ? `,{"ident":"flag","uid":"flag$${extraId}","cardMin":0,"cardMax":1,"elements":[]}` : "";
  return {
    kind: "instance",
    json: `{"elements":[{"ident":"Item","uid":"Item$${extraId}","super":"Base","cardMin":0,"cardMax":-1,"elements":[{"ident":"cost","uid":"cost$${extraId}","reference":"int","cardMin":1,"cardMax":1,"value":${costToken},"elements":[]}${flagJson}]}]}`,
  };
}

// [utest->req~saved-results~1]
test("four-way export membership preserves exact records and original retained order across filters, sorting, removals and selection", () => {
  const dataset = new ResultDataset(association, multiTypeMetadata);
  const raw: SolutionRecord[] = [
    makeItemRecord("9007199254740993", true, "1"),
    makeItemRecord("9007199254740992", false, "2"),
    makeItemRecord("10", true, "3"),
    makeItemRecord("5", false, "4"),
  ];
  dataset.append(association, raw);
  const matrix = new MatrixModel(dataset);
  const selection = new AnalysisSelection(matrix);
  const costKey = JSON.stringify(["Item", "cost"]);
  const flagKey = JSON.stringify(["Item", "flag"]);

  // Select variant 4 (will be filtered out), variant 1 (will be removed), and variant 3 (matching).
  selection.set(dataset.records[3]!.id, true);
  selection.set(dataset.records[0]!.id, true);
  selection.set(dataset.records[2]!.id, true);

  // Remove variant 1 from working set, filter to require flag, and sort ascending (3 before 1, etc.).
  matrix.remove(dataset.records[0]!.id);
  matrix.setFilter(flagKey, { choice: "require" });
  matrix.sort(costKey, "ascending");

  assert.deepEqual(matrix.exportRecords("all"), raw);
  assert.deepEqual(matrix.exportRecords("working"), [raw[1], raw[2], raw[3]]);
  assert.deepEqual(matrix.exportRecords("matching"), [raw[2]]);
  assert.deepEqual(matrix.exportRecords("selected", selection), [raw[0], raw[2], raw[3]]);

  // Verify retained order holds for matching even when descending sort reverses visual order.
  matrix.clearFilter(flagKey);
  matrix.sort(costKey, "descending");
  assert.equal(matrix.snapshot().matching[0]!.ordinal, 2); // 9007199254740992 visually first
  assert.deepEqual(matrix.exportRecords("matching"), [raw[1], raw[2], raw[3]]);

  // Native JSON lines keep exact unrounded bigint tokens.
  const selectedData = matrix.exportData("selected", selection);
  assert.ok(selectedData.includes("9007199254740993"));
  assert.equal(savedData(selectedData).length, 3);
  assert.throws(() => matrix.exportRecords("selected", null), /Selected export/);
});

// [utest->req~saved-results~1]
test("legacy text .data import preserves bigints, exact decimals, rationals, doubles, strings, bitvectors, references and multiplicity", () => {
  const dataset = new ResultDataset(association, multiTypeMetadata);
  const legacyText = [
    "=== Instance 1 Begin ===",
    "",
    "c0_Item$0 : c0_Base ",
    "\tc0_cost$0 : clafer  =  9007199254740993 ",
    "\tc0_link$0 : c0_Target  =  c0_Target$0 ",
    "\tc0_dec$0 : clafer  =  -0.0000001 ",
    "\tc0_rat$0 : clafer  =  1/3 ",
    "\tc0_dbl$0 : clafer  =  Infinity ",
    '\tc0_label$0 : clafer  =  "a; b = c -> d \\"quoted\\" λ" ',
    "\tc0_bits$0 : clafer  =  0xff ",
    "c0_Item$1 : c0_Base ",
    "\tc0_cost$1 : clafer  =  9007199254740992 ",
    "\tc0_rat$1 : clafer  =  0.5 ",
    "\tc0_dbl$1 : clafer  =  -0.0 ",
    "c0_Target$0 : clafer ",
    "--- Instance 1 End ---",
    "",
    "=== Instance 2 Begin ===",
    "",
    "Item$2",
    "  cost$2 -> 42",
    "  rat$2 -> (root-obj (+ (^ x 2) (- 2)) 1)",
    "  dbl$2 -> NaN",
    '  label$2 = "key = val -> end; café"',
    "  bits$2 -> 255",
    "  flag$2",
    "--- Instance 2 End ---",
  ].join("\n");

  const records = savedData(legacyText, dataset.schema);
  assert.equal(records.length, 2);
  dataset.append(association, records);

  const first = dataset.records[0]!.states[0]!;
  assert.equal(first.node("cost$0")!.value.kind, "number");
  assert.equal((first.node("cost$0")!.value as { text: string }).text, "9007199254740993");
  assert.equal((first.node("cost$1")!.value as { text: string }).text, "9007199254740992");
  assert.deepEqual(first.node("link$0")!.value, { kind: "reference", target: "Target$0" });
  assert.equal((first.node("dec$0")!.value as { text: string }).text, "-0.0000001");
  assert.equal((first.node("rat$0")!.value as { text: string }).text, "1/3");
  assert.equal((first.node("rat$1")!.value as { text: string }).text, "1/2");
  assert.deepEqual(first.node("dbl$0")!.value, { kind: "double-special", text: "Infinity" });
  assert.equal((first.node("dbl$1")!.value as { text: string }).text, "-0.0");
  assert.deepEqual(first.node("label$0")!.value, { kind: "string", text: 'a; b = c -> d "quoted" λ' });
  assert.deepEqual(first.node("bits$0")!.value, { kind: "bitvector", width: 8, hex: "0xff", unsigned: "255" });
  assert.equal(first.occurrences(["Item"]).length, 2);

  const second = dataset.records[1]!.states[0]!;
  assert.deepEqual(second.node("rat$2")!.value, { kind: "algebraic", text: "(root-obj (+ (^ x 2) (- 2)) 1)" });
  assert.deepEqual(second.node("dbl$2")!.value, { kind: "double-special", text: "NaN" });
  assert.deepEqual(second.node("label$2")!.value, { kind: "string", text: "key = val -> end; café" });
  assert.deepEqual(second.node("bits$2")!.value, { kind: "bitvector", width: 8, hex: "0xff", unsigned: "255" });
  assert.deepEqual(second.node("flag$2")!.value, { kind: "presence" });
});

// [utest->req~saved-results~1]
test("legacy text .data rejects truncated, mismatched, malformed, ambiguous, duplicate and unresolved input atomically", () => {
  const dataset = new ResultDataset(association, multiTypeMetadata);
  const schema = dataset.schema;
  const badInputs: [string, RegExp][] = [
    ["=== Instance 1 Begin ===\nItem$0\n", /Truncated/],
    ["=== Instance 1 Begin ===\nItem$0\n=== Instance 2 Begin ===\nItem$1\n--- Instance 2 End ---", /Truncated/],
    ["=== Instance 1 Begin ===\nItem$0\n--- Instance 2 End ---", /Mismatched/],
    ["=== Instance 1 Begin ===\n--- Instance 1 End ---", /Empty/],
    ["=== Instance 1 Begin ===\n  Item$0\n--- Instance 1 End ---", /Top-level/],
    ["=== Instance 1 Begin ===\nItem$0\n \tcost$0 -> 1\n--- Instance 1 End ---", /Mixed tabs and spaces/],
    ["=== Instance 1 Begin ===\nItem$0\n\tcost$0 -> 1\n  flag$0\n--- Instance 1 End ---", /Mixed tab and space/],
    ["=== Instance 1 Begin ===\nItem$0\n    cost$0 -> 1\n  flag$0\n--- Instance 1 End ---", /Inconsistent indentation/],
    ["=== Instance 1 Begin ===\nUnknown$0\n--- Instance 1 End ---", /Unknown declaration/],
    ["=== Instance 1 Begin ===\nItem$0\nItem$0\n--- Instance 1 End ---", /Duplicate concrete identity/],
    ["=== Instance 1 Begin ===\nItem$0\n  cost$0 -> 1.5\n--- Instance 1 End ---", /Invalid integer/],
    ["=== Instance 1 Begin ===\nItem$0\n  bits$0 -> 0x1ff\n--- Instance 1 End ---", /exceeds width/],
    ['=== Instance 1 Begin ===\nItem$0\n  label$0 = "unterminated\n--- Instance 1 End ---', /Invalid result JSON/],
    ["=== Instance 1 Begin ===\nItem$0\n--- Instance 1 End ---\ntrailing garbage", /Unexpected line/],
  ];
  for (const [input, pattern] of badInputs) {
    assert.throws(() => savedData(input, schema), pattern, input);
  }
  // Unresolved reference inside a second instance rejects the entire batch atomically on dataset.append.
  const validFirst = "=== Instance 1 Begin ===\nItem$0\n  cost$0 -> 1\n--- Instance 1 End ---\n";
  const unresolvedSecond = "=== Instance 2 Begin ===\nItem$1\n  link$1 -> Target$99\n--- Instance 2 End ---\n";
  const batch = savedData(validFirst + unresolvedSecond, schema);
  assert.throws(() => dataset.append(association, batch), /Unresolved concrete reference/);
  assert.equal(dataset.records.length, 0);
});

// [utest->req~saved-results~1]
test("paired .clafer-run.json round-trips static and trace runs, preserves Draft on Reference reopen, and rejects corruption atomically", () => {
  const rawRecord = makeItemRecord("9007199254740993", true, "0");
  const traceRecord: SolutionRecord = { kind: "trace", json: `{"states":[${rawRecord.json},${makeItemRecord("4", false, "1").json}],"loop":0}` };
  const bundle: SavedRunBundle = {
    format: SAVED_RUN_FORMAT,
    version: SAVED_RUN_VERSION,
    source: { title: "SavedModel.cfr", entry: "model.cfr", files: { "model.cfr": "Item *\n  cost -> int\n" } },
    closure,
    declarations: multiTypeMetadata,
    provenance: {
      tool: "optimize",
      backend: "z3",
      outcome: "exhausted",
      membership: "selected",
      exportedAt: "2026-12-27T12:00:00.000Z",
      requestedSettings: defaults("optimize", "z3"),
      effectiveBounds: { defaultScope: 5, named: { Item: 5 }, integers: null },
      originalRunId: identity.runId,
      originalRevision: identity.revision,
      originalToolchainRevision: TOOLCHAIN.revision,
    },
    records: [rawRecord],
  };

  const encoded = encodeSavedRun(bundle);
  const decoded = decodeSavedRun(encoded);
  assert.deepEqual(decoded.records, [rawRecord]);
  assert.equal(decoded.provenance.membership, "selected");
  assert.equal(decoded.provenance.backend, "z3");

  // Reopen into Optimize Reference while preserving unsaved Draft.
  const ws = new Workspace({ title: "Work.cfr", entry: "Work.cfr", files: { "Work.cfr": "A\n" } });
  ws.selectTool("optimize");
  ws.editFile("model.cfr", "DraftUnsaved\n");
  const refProposal = ws.proposeSavedRun(decoded, { tool: "optimize", slot: "reference" });
  assert.equal(refProposal.requiresConfirmation, false);
  assert.equal(ws.open(refProposal.id), "opened");
  assert.deepEqual(ws.active, { tool: "optimize", slot: "reference" });
  const refDoc = ws.document({ tool: "optimize", slot: "reference" })!;
  assert.equal(refDoc.runs.length, 1);
  assert.equal(refDoc.runs[0]!.savedRun?.membership, "selected");
  assert.deepEqual(analysisRecords(refDoc.runs[0]!), [rawRecord]);
  assert.equal(ws.document({ tool: "optimize", slot: "draft" })!.source.files["model.cfr"], "DraftUnsaved\n");

  // Appending another compatible .clafer-run.json into the reopened Optimize analysis succeeds; trace bundle rejects.
  const appended = ws.appendData(refDoc.runs[0]!.ticket, "more.clafer-run.json", encoded);
  assert.equal(appended, 1);
  const updatedRun = ws.document({ tool: "optimize", slot: "reference" })!.runs[0]!;
  assert.equal(analysisRecords(updatedRun).length, 2);

  // Reopening a trace bundle into IDE works without starting a solver.
  const ideTraceBundle: SavedRunBundle = {
    ...bundle,
    provenance: { ...bundle.provenance, tool: "ide", requestedSettings: defaults("ide", "z3"), membership: "all" },
    records: [traceRecord],
  };
  const ideEncoded = encodeSavedRun(ideTraceBundle);
  const ideProposal = ws.proposeSavedRun(decodeSavedRun(ideEncoded), { tool: "ide", slot: "reference" });
  assert.equal(ws.open(ideProposal.id), "opened");
  const ideRun = ws.document({ tool: "ide", slot: "reference" })!.runs[0]!;
  assert.equal(analysisRecords(ideRun)[0]!.kind, "trace");
  assert.throws(() => ws.appendData(updatedRun.ticket, "trace.clafer-run.json", ideEncoded), /static native instances/);
  assert.equal(analysisRecords(ws.document({ tool: "optimize", slot: "reference" })!.runs[0]!).length, 2);

  // Corrupt/truncated/duplicate-key/wrong-version bundles reject atomically.
  assert.throws(() => decodeSavedRun(encoded.slice(0, -10)), /Invalid result JSON/);
  assert.throws(() => decodeSavedRun(encoded.replace('"version": 1', '"version": 2')), /Unsupported/);
  assert.throws(() => decodeSavedRun(encoded.replace('"format":', '"format":"x","format":')), /Duplicate/);
  assert.throws(() => decodeSavedRun(encoded.replace('9007199254740993', '\\"not-an-int\\"')), /Invalid int/);
});

// [utest->req~saved-results~1]
// [utest->req~result-values~1]
test("legacy real expansion is bounded before allocation and safe values remain exact", async () => {
  const dataset = new ResultDataset(association, multiTypeMetadata);
  const text = (value: string) => `=== Instance 1 Begin ===\nItem$0\n  rat$0 -> ${value}\n--- Instance 1 End ---\n`;
  for (const value of ["1e10000", "-1e-10000", "0e100000000", "-0e-100000000", "1.25e2", "-1.25e-2"]) {
    const restored = new ResultDataset(association, multiTypeMetadata);
    restored.append(association, savedData(text(value), dataset.schema));
    const actual = restored.records[0]!.states[0]!.node("rat$0")!.value;
    assert.equal(actual.kind, "number");
    if (actual.kind === "number") assert.equal(compareExact(actual.exact, decimal(value)), 0, value);
  }
  dataset.append(association, [makeItemRecord("5")]);
  for (const value of ["1e10001", "1e-10001"]) {
    assert.throws(() => dataset.append(association, savedData(text("1") + text(value), dataset.schema)), /supported decimal expansion/);
    assert.equal(dataset.records.length, 1, "the entire failing import leaves retained data unchanged");
  }
  // Keep the adversarial case isolated so a regression cannot hang the test runner.
  const worker = new Worker(`
    const { parentPort, workerData } = require('node:worker_threads');
    (async () => {
      const { savedData } = await import(workerData.decoder);
      const { ResultSchema } = await import(workerData.schemaModule);
      const schema = new ResultSchema(workerData.declarations);
      const errors = workerData.inputs.map(text => { try { savedData(text, schema); return null; } catch (e) { return e.message; } });
      parentPort.postMessage(errors);
    })();
  `, { eval: true, resourceLimits: { maxOldGenerationSizeMb: 64 }, workerData: {
    decoder: new URL("../src/results/saved-data.ts", import.meta.url).href,
    schemaModule: new URL("../src/results/schema.ts", import.meta.url).href,
    declarations: multiTypeMetadata.declarations, inputs: [text("1e100000000"), text("1e-100000000")],
  } });
  try {
    const errors = await new Promise<string[]>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Legacy numeric import failed to reject promptly")), 3000);
      worker.once("message", messages => { clearTimeout(timer); resolve(messages); });
      worker.once("error", error => { clearTimeout(timer); reject(error); });
    });
    assert.equal(errors.length, 2);
    for (const message of errors) assert.match(message, /supported decimal expansion/);
  } finally { await worker.terminate(); }
  // Native JSON decimal tokens remain compact; this limit only bounds legacy real conversion.
  const json = '{"elements":[{"ident":"Item","uid":"Item$0","super":"Base","cardMin":0,"cardMax":-1,"elements":[{"ident":"dec","uid":"dec$0","reference":"decimal","cardMin":0,"cardMax":1,"value":1e100000000,"elements":[]}]}]}';
  const records = savedData(json, dataset.schema);
  const restored = new ResultDataset(association, multiTypeMetadata); restored.append(association, records);
  assert.equal(restored.records[0]!.record.json, json);
  const value = restored.records[0]!.states[0]!.node("dec$0")!.value;
  assert.equal(value.kind, "number");
  if (value.kind === "number") assert.equal(value.exact.exponent, 100000000n);
});

// [utest->req~saved-results~1]
test("ambiguous native string text rejects instead of fabricating declarations; quoted legacy strings preserve escapes", () => {
  const dataset = new ResultDataset(association, multiTypeMetadata);
  dataset.append(association, [makeItemRecord("5")]);
  for (const value of ['-> first\n  flag$9', '-> "looks quoted"', '= unquoted', '-> first\rsecond', '-> first\n--- Instance 1 End ---']) {
    const text = `=== Instance 1 Begin ===\nItem$0\n  label$0 ${value}\n--- Instance 1 End ---\n`;
    assert.throws(() => dataset.append(association, savedData(text, dataset.schema)));
    assert.equal(dataset.records.length, 1);
    assert.equal(dataset.records[0]!.states[0]!.node("flag$9"), undefined);
  }
  const payload = 'first\n  flag$9\r\n--- Instance 1 End ---\n"quoted"; café';
  const text = `=== Instance 1 Begin ===\nItem$1\n  label$1 = ${JSON.stringify(payload)}\n--- Instance 1 End ---\n`;
  dataset.append(association, savedData(text, dataset.schema));
  assert.deepEqual(dataset.records[1]!.states[0]!.node("label$1")!.value, { kind: "string", text: payload });
  assert.equal(dataset.records[1]!.states[0]!.nodes.length, 2);
});

// [utest->req~saved-results~1]
test("paired append compares absent declarations and semantic shapes, independent of metadata ordering", () => {
  const empty: SolutionRecord = { kind: "instance", json: '{"elements":[]}' };
  const bundle: SavedRunBundle = {
    format: SAVED_RUN_FORMAT, version: SAVED_RUN_VERSION,
    source: { title: "A.cfr", entry: "A.cfr", files: { "A.cfr": "A ?\n" } }, closure,
    declarations: multiTypeMetadata,
    provenance: { tool: "optimize", backend: "z3", outcome: "instances", membership: "all", exportedAt: "2026-12-28T00:00:00.000Z",
      requestedSettings: defaults("optimize", "z3"), effectiveBounds: null, originalRunId: identity.runId,
      originalRevision: 1, originalToolchainRevision: TOOLCHAIN.revision }, records: [empty],
  };
  const ws = new Workspace(); const proposal = ws.proposeSavedRun(bundle, { tool: "optimize", slot: "reference" });
  assert.equal(ws.open(proposal.id), "opened");
  const run = ws.document({ tool: "optimize", slot: "reference" })!.runs[0]!;
  const changed = (uid: string, change: (d: any) => void) => {
    const declarations = structuredClone(multiTypeMetadata.declarations);
    change(declarations.find(d => d.uid === uid)); return { ...multiTypeMetadata, declarations };
  };
  const incompatible = [
    { ...multiTypeMetadata, declarations: multiTypeMetadata.declarations.filter(d => d.uid !== "flag") },
    changed("flag", d => { d.abstract = true; }),
    changed("flag", d => { d.shape.cardinality.max = 2; }),
    changed("flag", d => { d.shape.groupCardinality.keyword = true; }),
    changed("flag", d => { d.shape.parent = "Target"; d.path = ["Target", "flag"]; }),
    changed("Item", d => { d.shape.super = null; }),
    changed("link", d => { d.shape.reference.set = true; }),
    changed("link", d => { d.shape.reference.targets = ["Item"]; d.shape.wireReference = "Item"; }),
    changed("dec", d => { d.shape.reference.primitive = "real"; d.shape.wireReference = "real"; }),
  ];
  for (const declarations of incompatible) {
    const incoming = encodeSavedRun({ ...bundle, declarations });
    assert.throws(() => ws.appendData(run.ticket, "different.clafer-run.json", incoming), /different captured declaration schema/);
    assert.equal(analysisRecords(ws.document({ tool: "optimize", slot: "reference" })!.runs[0]!).length, 1);
  }
  const unions = changed("link", d => { d.shape.reference.targets = ["Target", "Item"]; });
  const reversedTargets = structuredClone(unions.declarations);
  (reversedTargets.find(d => d.uid === "link")!.shape!.reference!.targets as string[]).reverse();
  assert.equal(new ResultSchema(unions.declarations).compatibleWith(new ResultSchema(reversedTargets)), true);
  const aliases = changed("cost", d => { d.shape.reference.primitive = "integer"; d.shape.wireReference = "integer"; });
  assert.equal(new ResultSchema(aliases.declarations).compatibleWith(new ResultSchema(multiTypeMetadata.declarations)), true);
  const reordered = JSON.parse(JSON.stringify(bundle, null, 2));
  reordered.declarations.declarations.reverse();
  for (const d of reordered.declarations.declarations) d.shape = Object.fromEntries(Object.entries(d.shape).reverse());
  assert.equal(ws.appendData(run.ticket, "equivalent.clafer-run.json", JSON.stringify(Object.fromEntries(Object.entries(reordered).reverse()))), 1);
  assert.equal(ws.appendData(run.ticket, "native.data", empty.json), 1, "raw native JSON remains bound to destination schema");
});

// [utest->req~saved-results~1]
// [utest->req~result-values~1]
test("savedData parses 0.6.x Choco/Z3 text (-> type = value), strips REPL prompts, accepts mixed JSON/text streams and unwraps single-state trace JSON losslessly", () => {
  const dataset = new ResultDataset(association, multiTypeMetadata);
  const schema = dataset.schema;

  // 1. Mixed stream: REPL prompts + formatVersion 2 JSON + 0.6.x Choco/Z3 text + lossless single-state trace JSON.
  const v2Json = '{"formatVersion":2,"elements":[{"uid":"Item#1","declarationUid":"Item","elements":[{"uid":"cost#1","declarationUid":"cost","value":9007199254740993,"elements":[]},{"uid":"bits#1","declarationUid":"bits","value":{"type":"bv","width":8,"hex":"0x0a"},"elements":[]}]}]}';
  const chocoText = [
    "=== Instance 2 Begin ===",
    "Target$0",
    "Item$0 : Base",
    "  cost$0 -> int = 42 ",
    "  dec$0 -> decimal = 250.0 ",
    "  rat$0 -> real = 1/3 ",
    "  dbl$0 -> double = 1.5 ",
    "  bits$0 -> bv8 = 0xff ",
    "  link$0 -> Target = Target$0 ",
    "--- Instance 2 End ---",
  ].join("\n");
  const singleStateTrace = '{"states":[{"formatVersion":2,"elements":[{"uid":"Item#3","declarationUid":"Item","elements":[{"uid":"cost#3","declarationUid":"cost","value":9007199254740995,"elements":[]}]}]}],"loop":0}';
  const mixed = [
    "Choco> " + v2Json,
    "Z3> ",
    "ClaferChocoIG> " + chocoText,
    "Alloy> claferIG> ClaferZ3IG> " + singleStateTrace,
    "Choco>",
  ].join("\n");

  const records = savedData(mixed, schema);
  assert.equal(records.length, 3);
  assert.equal(records[0]!.json, v2Json);
  assert.ok(records[2]!.json.includes("9007199254740995"), "single-state trace unwrapping preserves exact lossless integer token");
  dataset.append(association, records);
  assert.equal(dataset.records.length, 3);

  const rec1 = dataset.records[0]!.states[0]!;
  assert.equal((rec1.node("cost#1")!.value as { text: string }).text, "9007199254740993");
  assert.deepEqual(rec1.node("bits#1")!.value, { kind: "bitvector", width: 8, hex: "0x0a", unsigned: "10" });

  const rec2 = dataset.records[1]!.states[0]!;
  assert.equal((rec2.node("cost$0")!.value as { text: string }).text, "42");
  assert.equal((rec2.node("dec$0")!.value as { text: string }).text, "250.0");
  assert.equal((rec2.node("rat$0")!.value as { text: string }).text, "1/3");
  assert.equal((rec2.node("dbl$0")!.value as { text: string }).text, "1.5");
  assert.deepEqual(rec2.node("bits$0")!.value, { kind: "bitvector", width: 8, hex: "0xff", unsigned: "255" });
  assert.deepEqual(rec2.node("link$0")!.value, { kind: "reference", target: "Target$0" });

  const rec3 = dataset.records[2]!.states[0]!;
  assert.equal((rec3.node("cost#3")!.value as { text: string }).text, "9007199254740995");

  // 2. Reject mismatched declared types, ambiguous -> string = ... lines (preserving #59), and multi-state or non-zero-loop traces.
  assert.throws(() => savedData("=== Instance 1 Begin ===\nItem$0\n  cost$0 -> real = 42\n--- Instance 1 End ---\n", schema), /Value type real disagrees/);
  assert.throws(() => savedData('=== Instance 1 Begin ===\nItem$0\n  label$0 -> string = "quoted"\n--- Instance 1 End ---\n', schema), /Ambiguous string/);
  assert.throws(() => savedData('=== Instance 1 Begin ===\nItem$0\n  label$0 -> string = unquoted\n--- Instance 1 End ---\n', schema), /Ambiguous string/);
  assert.throws(() => savedData('{"states":[{"elements":[]},{"elements":[]}],"loop":0}', schema), /single-state/);
  assert.throws(() => savedData('{"states":[{"elements":[]}],"loop":1}', schema), /single-state/);
});
