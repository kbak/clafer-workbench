import { test } from "node:test";
import assert from "node:assert/strict";
import { ClaferToolchain, installationFromRoot } from "../server/toolchain.ts";
import { TOOLCHAIN } from "../src/toolchain/contract.ts";
import type { SolutionRecord, SourceDocument } from "../src/toolchain/contract.ts";
import { defaults } from "../src/toolchain/commands.ts";
import { ResultDataset } from "../src/results/store.ts";
import { MatrixModel } from "../src/results/matrix.ts";
import { savedData } from "../src/results/saved-data.ts";
import { decodeSavedRun, encodeSavedRun, SAVED_RUN_FORMAT, SAVED_RUN_VERSION } from "../src/results/saved-run.ts";
import { Workspace } from "../src/workspace/workspace.ts";
import { analysisContext, analysisRecords } from "../src/results/analysis.ts";
import { readSolutions } from "../src/toolchain/protocol.ts";

const root = process.env.CLAFER_TOOLCHAIN_ROOT;
if (!root) throw new Error("Saved-results native tests require the pinned native toolchain");
const toolchain = new ClaferToolchain(installationFromRoot(root));
const source = (entry: string, text: string): SourceDocument => ({
  documentId: "native-saved",
  revision: 1,
  entry,
  files: { [entry]: text },
});

const ptModel = `//# OPTIONS --minint=-100 --maxint=100
abstract Feature
    cost -> integer
        [ this >= 0 ]

abstract Entity
    f1 : Feature ?
        [cost = 1]
    f2 : Feature ?
        [cost = 2]
    f3 : Feature ?
        [cost = 3]
    totalCost : integer = sum Feature.cost

myEntity : Entity

<<min myEntity.totalCost >>
`;

const ptLegacyData = `=== Instance 1 Begin ===

c0_myEntity$0 : c0_Entity 
\tc0_f1$0 : c0_Feature 
\t\tc0_cost$0 : clafer  =  1 
\tc0_f3$0 : c0_Feature 
\t\tc0_cost$2 : clafer  =  3 
\tc0_totalCost$0 : clafer  =  4 
--- Instance 1 End ---

=== Instance 2 Begin ===

c0_myEntity$0 : c0_Entity 
\tc0_f1$0 : c0_Feature 
\t\tc0_cost$0 : clafer  =  1 
\tc0_f2$0 : c0_Feature 
\t\tc0_cost$1 : clafer  =  2 
\tc0_f3$0 : c0_Feature 
\t\tc0_cost$2 : clafer  =  3 
\tc0_totalCost$0 : clafer  =  6 
--- Instance 2 End ---
`;

// [utest->req~saved-results~1]
test("real pt.cfr loads legacy c0_ text .data against captured 0.7.0 declarations and evaluates exact objectives", async () => {
  const loaded = await toolchain.loadModel(source("pt.cfr", ptModel));
  assert.equal(loaded.status, "loaded", loaded.message ?? "");
  assert.ok(loaded.closure && loaded.declarations && loaded.declarations.error === null);

  const association = { identity: loaded.identity, closureDigest: loaded.closure.digest };
  const dataset = new ResultDataset(association, loaded.declarations);
  const records = savedData(ptLegacyData, dataset.schema);
  assert.equal(records.length, 2);
  dataset.append(association, records);

  const matrix = new MatrixModel(dataset, loaded.declarations.objectives);
  assert.equal(matrix.objectives.goals.length, 1);
  const vals = dataset.records.map(v => matrix.objectives.value(v, 0));
  assert.deepEqual(vals.map(v => v.kind === "number" ? v.exact.numerator.toString() : v.kind), ["4", "6"]);
  const snapshot = matrix.snapshot();
  assert.equal(snapshot.retained, 2);
  assert.equal(snapshot.working, 2);
});

// [utest->req~saved-results~1]
test("real Z3 multi-type SolutionView text round-trips through savedData preserving exact numbers, references and multiplicity", async t => {
  const model = [
    "Target 2",
    "Item 2",
    "  link -> Target",
    "n -> int = 9007199254740993",
    "r -> real",
    "[ r * 3 = 1 ]",
    "x -> decimal = 0.1",
    "d -> double = 1.0e-1",
    "b -> bv8 = 0xff",
    "",
  ].join("\n");
  const opened = await toolchain.openSession(source("types.cfr", model), { backend: "z3", tool: "ide", limit: 1, scope: 2 });
  const session = opened.session!;
  assert.ok(session);
  t.after(() => session.terminate());
  const started = await session.started;
  const original = readSolutions(started.stdout).records[0]!;
  assert.ok(original, started.stdout + started.stderr);

  const views = await toolchain.solutionViews({
    association: { identity: session.identity, closureDigest: session.closure.digest },
    declarations: session.declarations,
    backend: "z3",
    ordinal: 1,
    record: original,
    previous: null,
  });

  const association = { identity: session.identity, closureDigest: session.closure.digest };
  const before = new ResultDataset(association, session.declarations);
  before.append(association, [original]);
  const reimportedRecords = savedData(views.full.text, before.schema);
  assert.equal(reimportedRecords.length, 1);
  const after = new ResultDataset(association, session.declarations);
  after.append(association, reimportedRecords);

  const origState = before.records[0]!.states[0]!;
  const nextState = after.records[0]!.states[0]!;
  assert.equal(nextState.nodes.length, origState.nodes.length);
  for (const node of origState.nodes) {
    const matched = nextState.node(node.id);
    assert.ok(matched, `Expected concrete ID ${node.id} after SolutionView text round trip`);
    assert.deepEqual(matched.value, node.value);
    assert.deepEqual(matched.concretePath, node.concretePath);
  }
});

// [utest->req~saved-results~1]
test("paired .clafer-run.json round-trips a real Alloy temporal trace and renders natively without a solver", async t => {
  const model = "Machine\n  xor mode\n    initial idle\n    active\n  [ mode.idle --> mode.active ]\n";
  const opened = await toolchain.openSession(source("Machine.cfr", model), { backend: "alloy", tool: "ide", limit: 1, scope: 1, traceLength: 3 });
  const session = opened.session!;
  assert.ok(session);
  t.after(() => session.terminate());
  const started = await session.started;
  const record: SolutionRecord = readSolutions(started.stdout).records[0]!;
  assert.equal(record.kind, "trace");

  const bundleJson = encodeSavedRun({
    format: SAVED_RUN_FORMAT,
    version: SAVED_RUN_VERSION,
    source: { title: "Machine.cfr", entry: "Machine.cfr", files: { "Machine.cfr": model } },
    closure: session.closure,
    declarations: session.declarations,
    provenance: {
      tool: "ide",
      backend: "alloy",
      outcome: "instances",
      membership: "all",
      exportedAt: "2026-12-27T12:00:00.000Z",
      requestedSettings: defaults("ide", "alloy"),
      effectiveBounds: { defaultScope: 1, named: {}, integers: { min: -8, max: 7, bitwidth: 4 }, traceLength: 3 },
      originalRunId: session.identity.runId,
      originalRevision: session.identity.revision,
      originalToolchainRevision: TOOLCHAIN.revision,
    },
    records: [record],
  });

  const ws = new Workspace();
  const decoded = decodeSavedRun(bundleJson);
  const proposal = ws.proposeSavedRun(decoded, { tool: "ide", slot: "reference" });
  assert.equal(ws.open(proposal.id), "opened");
  const reopenedRun = ws.document({ tool: "ide", slot: "reference" })!.runs[0]!;
  const ctx = analysisContext(reopenedRun)!;
  const restored = analysisRecords(reopenedRun);
  assert.equal(restored.length, 1);
  assert.equal(restored[0]!.kind, "trace");
  assert.equal(restored[0]!.json, record.json);

  // Render the reopened trace via native SolutionView without starting a solver session.
  const views = await toolchain.solutionViews({
    association: { identity: ctx.identity, closureDigest: ctx.closure.digest },
    declarations: ctx.declarations,
    backend: "alloy",
    ordinal: 1,
    record: restored[0]!,
    previous: null,
  });
  assert.match(views.full.text, /=== Trace 1 Begin ===/);
  assert.match(views.full.text, /Loop back to state/);
  assert.match(views.full.dot, /style=dashed, label="loop"/);
});

// [utest->req~saved-results~1]
test("native multiline strings cannot fabricate imported nodes and round-trip losslessly through JSON and paired runs", async () => {
  const model = 'r -> real = 1\ns -> string = "first\\nt$0 -> invented"\nt -> string 0\n';
  const input = source("Strings.cfr", model);
  const result = await toolchain.solve(input, { backend: "z3", tool: "ide", limit: 1, scope: 1 });
  assert.equal(result.process.code, 0, result.process.stderr || result.process.stdout);
  assert.equal(result.records.length, 1);
  const association = { identity: result.identity, closureDigest: result.closure!.digest };
  const original = new ResultDataset(association, result.declarations!); original.append(association, result.records);
  const views = await toolchain.solutionViews({ association, declarations: result.declarations!, backend: "z3", ordinal: 1, record: result.records[0]!, previous: null });
  assert.match(views.full.text, /s(?:\$\d+)? -> first\nt\$0 -> invented/);
  assert.throws(() => savedData(views.full.text, original.schema), /Ambiguous string.*native JSON/s);
  const bundle = encodeSavedRun({
    format: SAVED_RUN_FORMAT, version: SAVED_RUN_VERSION,
    source: { title: "Strings.cfr", entry: input.entry, files: input.files },
    closure: result.closure!, declarations: result.declarations!,
    provenance: { tool: "ide", backend: "z3", outcome: "instances", membership: "all", exportedAt: "2026-12-28T00:00:00.000Z",
      requestedSettings: defaults("ide", "z3"), effectiveBounds: null,
      originalRunId: result.identity.runId, originalRevision: result.identity.revision, originalToolchainRevision: TOOLCHAIN.revision },
    records: result.records,
  });
  for (const records of [savedData(result.records[0]!.json, original.schema), decodeSavedRun(bundle).records]) {
    const restored = new ResultDataset(association, result.declarations!); restored.append(association, records);
    assert.deepEqual(records, result.records, "native original JSON is retained exactly");
    assert.deepEqual(restored.records[0]!.states[0]!.nodes, original.records[0]!.states[0]!.nodes);
    assert.equal(restored.records[0]!.states[0]!.node("t$0"), undefined);
    assert.deepEqual(restored.records[0]!.states[0]!.nodes.find(n => n.value.kind === "string")!.value,
      { kind: "string", text: "first\nt$0 -> invented" });
  }
});
