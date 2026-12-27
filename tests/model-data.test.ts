import { test } from "node:test";
import assert from "node:assert/strict";
import { Workspace } from "../src/workspace/workspace.ts";
import type { Operation } from "../src/workspace/workspace.ts";
import type { LoadedModel } from "../src/toolchain/contract.ts";
import { TOOLCHAIN } from "../src/toolchain/contract.ts";
import { analysisDataset, analysisRecords, importedOrigin } from "../src/results/analysis.ts";
import { DATA_BYTES, savedData } from "../src/results/saved-data.ts";
import { optimizationSummary } from "../src/shell/optimization-view.ts";
const text = 'n -> int = 0\n';
const record = (value: string) => `{ "elements": [ { "ident":"n", "uid":"n$0", "cardMin":1, "cardMax":1, "reference":"int", "value":${value}, "elements":[] } ] }`;
function fixture() { const w = new Workspace(); w.selectTool('optimize'); w.editFile('model.cfr', text); return w; }
function loaded(op: Operation): LoadedModel {
  const identity = { runId: crypto.randomUUID(), documentId: op.source.documentId, revision: op.source.revision, sourceDigest: 'source', toolchainRevision: TOOLCHAIN.revision };
  return { identity, closure: { inputDigest: 'source', digest: 'closure', entry: op.source.entry, files: [] }, imports: { end: 'exited', code: 0, signal: null, stdout: '', stderr: '' }, status: 'loaded', message: null,
    declarations: { error: null, temporal: false, objectives: [], declarations: [{ uid: 'n', path: ['n'], abstract: false, shape: { parent: null, super: null, cardinality: { min: 1, max: 1 }, groupCardinality: { min: 0, max: -1, keyword: false }, reference: { primitive: 'int', targets: [], set: false }, wireReference: 'int' } }] } };
}
function load(w: Workspace) { const op = w.begin('load-model'), result = loaded(op); assert.equal(w.complete(op.ticket, { kind: 'load-model', value: result }), true); return { op, result }; }
// [utest->req~model-data~1]
test('saved JSON preserves exact tokens and embedded braces; every malformed tail fails instead of importing a prefix', () => {
  const first = record('9007199254740993'), second = '{\n"elements":[], "diagnostic":"} \\" [ { 🚲"\n}';
  assert.deepEqual(savedData(` \n${first}\r\n${second}\t`).map(r => r.json), [first, second]);
  for (const suffix of ['garbage', '{"elements":[', '{"elements":[],"elements":[]}', '{"states":[],"loop":0}', '[{"elements":[]}]', '\u00a0', '{"elements":[}]']) assert.throws(() => savedData(first + '\n' + suffix));
  for (const empty of ['', ' \n\t', '=== Instance 1 Begin ===\n']) assert.throws(() => savedData(empty));
  assert.throws(() => savedData(' '.repeat(DATA_BYTES + 1)), /64 MiB/);
  assert.doesNotThrow(() => savedData('{"elements":[],"d":' + '['.repeat(511) + ']'.repeat(511) + '}'));
  assert.throws(() => savedData('{"elements":[],"d":' + '['.repeat(512) + ']'.repeat(512) + '}'), /nesting/);
});
// [utest->req~model-data~1]
test('append is atomic, retains repeated concrete IDs and exact values, and never certifies imported instances against constraints', () => {
  const w = fixture(), { op, result } = load(w);
  assert.equal(w.document()!.activeSessionId, null); assert.equal(w.document()!.activeAnalysisId, op.ticket.operationId);
  w.appendData(op.ticket, 'one.data', record('9007199254740992'));
  w.editFile('model.cfr', text + 'Edited ?\n'); w.appendData(op.ticket, 'two.data', record('9007199254740993'));
  const view = () => w.document(op.ticket)!.runs.find(r => r.ticket.operationId === op.ticket.operationId)!;
  const original = analysisRecords(view());
  for (const bad of [record('0') + '\n{', record('0') + '\n' + record('1').replaceAll('n$0', 'unknown$0'), record('1.2'), record('"1"')]) {
    assert.throws(() => w.appendData(op.ticket, 'bad.data', bad)); assert.deepEqual(analysisRecords(view()), original);
  }
  const data = analysisDataset(view())!; data.append(data.association, original);
  assert.equal(data.records.length, 2); assert.notEqual(data.records[0]!.id, data.records[1]!.id);
  assert.equal(data.records[0]!.states[0]!.nodes[0]!.id, data.records[1]!.states[0]!.nodes[0]!.id);
  assert.deepEqual(data.exportRecords('working').map(r => r.json), [record('9007199254740992'), record('9007199254740993')]);
  assert.equal(importedOrigin(view(), 2)?.name, 'two.data'); assert.equal(importedOrigin(view(), 0), null);
  assert.match(optimizationSummary(view()), /no solver run.*2 imported.*not verified/);
  assert.equal(view().matchesCurrentSource, false); assert.equal(view().source.files['model.cfr'], text);
  assert.deepEqual(view().imports, result.closure);
});
// [utest->req~model-data~1]
test('late data stays with captured Reference; replacement rejects it, while failed/cancelled model loads keep prior analysis', () => {
  const w = fixture(), draft = load(w);
  const proposal = w.proposeOpen({ title: 'Reference', entry: 'model.cfr', files: { 'model.cfr': text } }, { tool: 'optimize', slot: 'reference' }); w.open(proposal.id, true);
  const reference = load(w); w.selectSource('draft'); w.selectTool('ide');
  w.appendData(reference.op.ticket, 'reference.data', record('1'));
  assert.equal(analysisRecords(w.document(reference.op.ticket)!.runs[0]!).length, 1);
  assert.equal(analysisRecords(w.document(draft.op.ticket)!.runs[0]!).length, 0);
  w.selectTool('optimize'); w.selectSource('draft');
  const failure = w.begin('load-model'); w.complete(failure.ticket, { kind: 'load-model', value: { ...loaded(failure), status: 'failed', message: 'model error' } });
  assert.equal(w.document()!.activeAnalysisId, draft.op.ticket.operationId);
  const cancelledCapture = w.begin('load-model'); assert.ok(cancelledCapture.imports, 'same revision carries prior capture');
  w.cancel(cancelledCapture.ticket);
  assert.equal(w.complete(cancelledCapture.ticket, { kind: 'load-model', value: { ...loaded(cancelledCapture), closure: null, declarations: null, status: 'cancelled', message: 'Import capture cancelled' } }), true);
  assert.equal(w.document()!.activeAnalysisId, draft.op.ticket.operationId);
  const cancelled = w.begin('load-model'); w.cancel(cancelled.ticket);
  assert.equal(w.complete(cancelled.ticket, { kind: 'load-model', value: loaded(cancelled) }), false);
  assert.equal(w.document()!.activeAnalysisId, draft.op.ticket.operationId);
  const pending = w.begin('load-model'), next = w.begin('session');
  assert.equal(pending.signal.aborted, true); assert.equal(w.complete(pending.ticket, { kind: 'load-model', value: loaded(pending) }), false);
  assert.equal(w.document()!.activeAnalysisId, next.ticket.operationId); assert.deepEqual(next.imports, draft.result.closure);
  assert.throws(() => w.appendData(draft.op.ticket, 'late.data', record('2')), /no longer available/);
  assert.throws(() => w.begin('load-model'), /Quit/);
});
