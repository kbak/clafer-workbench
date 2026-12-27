import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { Workspace } from "../src/workspace/workspace.ts";
import { executeOperation } from "../src/workspace/operations.ts";
import { analysisDataset, analysisRecords } from "../src/results/analysis.ts";
import { ClaferToolchain, installationFromRoot } from "../server/toolchain.ts";
import { startService } from "../server/http.ts";
import { NativeClient } from "../src/client/native-client.ts";
const root = process.env.CLAFER_TOOLCHAIN_ROOT;
if (!root) throw new Error('Model-data checks require the pinned native toolchain');
const native = new ClaferToolchain(installationFromRoot(root));
const content = { title: 'Model', entry: 'model.cfr', files: { 'model.cfr': '//# OPTIONS --import part.cfr\nn -> int\n[ n = 9007199254740992 || n = 9007199254740993 ]\n', 'part.cfr': 'Extra ?\n' } };
// [utest->req~model-data~1]
test('native model-only HTTP loading captures imports without solving, then appends exact compatible instances', async t => {
  const forbidden = async (): Promise<never> => { throw new Error('Model-only loading must not run a solver'); };
  const service = await startService({ assets: path.resolve('dist'), client: { compile: native.compile.bind(native), solve: forbidden, openSession: forbidden, loadModel: native.loadModel.bind(native) } }); t.after(() => service.close());
  const w = new Workspace(); w.selectTool('optimize'); w.open(w.proposeOpen(content).id, true);
  const op = w.begin('load-model'), client = new NativeClient(service.origin, w.sessionId);
  assert.equal(await executeOperation(w, client, op), true);
  const view = () => w.document()!.runs.find(run => run.ticket.operationId === op.ticket.operationId)!;
  const loaded = view().result; assert.equal(loaded?.kind, 'load-model'); if (loaded?.kind !== 'load-model') assert.fail('expected loaded model');
  assert.equal(loaded.value.status, 'loaded'); assert.equal(w.document()!.activeSessionId, null);
  assert.deepEqual(new Set(view().imports!.files.map(f => f.id)), new Set(['model.cfr', 'part.cfr']));
  const solved = await native.solve(op.source, { tool: 'ide', backend: 'z3', scope: 1, limit: 5 });
  assert.equal(solved.records.length, 4);
  w.appendData(op.ticket, 'saved.data', solved.records.map(r => r.json).join('\n'));
  const dataset = analysisDataset(view())!; dataset.append(dataset.association, analysisRecords(view()));
  const values = dataset.records.map(r => r.states[0]!.nodes.find(n => dataset.schema.declaration(n.declarationUid).path[0] === 'n')!.value);
  assert.deepEqual(new Set(values.map(v => v.kind === 'number' ? v.text : null)), new Set(['9007199254740992', '9007199254740993']));
  assert.deepEqual(dataset.exportRecords('working'), solved.records);
  const again = w.begin('load-model'); assert.deepEqual(again.imports, view().imports);
  assert.equal(await executeOperation(w, client, again), true, 'the service retains this model-only import capture');
});
// [utest->req~model-data~1]
test('unsatisfiable static models still load without a feasibility claim; temporal, invalid and cancelled loads remain distinct', async () => {
  const source = (text: string) => ({ documentId: 'model', revision: 0, entry: 'model.cfr', files: { 'model.cfr': text } });
  const unsat = await native.loadModel(source('Feature\n[ no Feature ]\n<< max #Feature >>\n'));
  assert.equal(unsat.status, 'loaded'); assert.equal(unsat.declarations!.objectives!.length, 1); assert.equal('records' in unsat, false);
  const temporal = await native.loadModel(source('final Feature\n'));
  assert.equal(temporal.status, 'failed'); assert.match(temporal.message!, /static models only/);
  const invalid = await native.loadModel(source('Feature\n[ ] missing-syntax\n'));
  assert.equal(invalid.status, 'failed'); assert.ok(invalid.message);
  const cancelled = await native.loadModel(source('Feature ?\n'), { signal: AbortSignal.abort() }); assert.equal(cancelled.status, 'cancelled');
});
