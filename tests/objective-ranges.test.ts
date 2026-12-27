import { test } from "node:test";
import assert from "node:assert/strict";
import { ResultDataset } from "../src/results/store.ts";
import { MatrixModel } from "../src/results/matrix.ts";
import { AnalysisSelection } from "../src/results/selection.ts";
import type { Declaration, ObjectiveDeclaration } from "../src/sessions/contract.ts";
const association = { identity: { runId: 'run', documentId: 'draft', revision: 1, sourceDigest: 'source', toolchainRevision: 'pinned' }, closureDigest: 'imports' };
function declaration(uid: string, type: string | null): Declaration {
  return { uid, path: [uid], abstract: false, shape: { parent: null, super: null, cardinality: { min: 0, max: 1 }, groupCardinality: { min: 0, max: -1, keyword: false }, wireReference: type, reference: type ? { primitive: type, targets: [], set: false } : null } };
}
const goals: ObjectiveDeclaration[] = ['x', 'r'].map((uid, index) => ({ index, direction: index ? 'min' : 'max', file: 'model.cfr', line: index + 1, source: uid, expression: uid, projection: { kind: 'reference', argument: { kind: 'name', uid } } }));
goals.push({ ...goals[0]!, index: 2, source: 'unsupported', projection: { kind: 'unavailable', reason: 'operator not implemented' } });
function record(x: string | undefined, r = '1/3', feature = false) {
  return { kind: 'instance' as const, json: `{"elements":[{"ident":"x","uid":"x$1","reference":"int","cardMin":0,"cardMax":1,"elements":[]${x === undefined ? '' : ',"value":' + x}},{"ident":"r","uid":"r$1","reference":"real","cardMin":0,"cardMax":1,"elements":[],"value":{"type":"real","exact":"${r}"}}${feature ? ',{"ident":"f","uid":"f$1","cardMin":0,"cardMax":1,"elements":[]}' : ''}]}` };
}
function model(records = [record('9007199254740992', '1/3', true), record('9007199254740993', '2/3'), record('9007199254740994', '1', true)]) {
  const data = new ResultDataset(association, { declarations: [declaration('x', 'int'), declaration('r', 'real'), declaration('f', null)], error: null });
  data.append(association, records); return new MatrixModel(data, goals);
}
// [utest->req~objective-ranges~1]
test('exact objective ranges combine with feature filters without changing selection, working records or exports', () => {
  const matrix = model(), objectives = matrix.objectives, selection = new AnalysisSelection(matrix), selected = matrix.dataset.records;
  selection.selectMatching(); const originalExport = matrix.exportWorking();
  objectives.setRange(0, { min: '9007199254740993' }); assert.deepEqual(matrix.snapshot().matching.map(v => v.ordinal), [2, 3]);
  objectives.setRange(1, { max: '2/3' }); assert.deepEqual(matrix.snapshot().matching.map(v => v.ordinal), [2]);
  matrix.setFilter('["f"]', { choice: 'require' }); assert.equal(matrix.snapshot().matching.length, 0);
  assert.deepEqual(selection.selected(), selected); assert.equal(selection.exportSelected(), originalExport); assert.equal(matrix.exportWorking(), originalExport);
  matrix.clearFilter('["f"]'); matrix.remove(selected[1]!.id); assert.equal(matrix.snapshot().matching.length, 0);
  assert.equal(objectives.domain(0).max?.text, '9007199254740994'); assert.deepEqual(selection.selected(), selected);
  matrix.undo(); assert.deepEqual(matrix.snapshot().matching.map(v => v.ordinal), [2]); assert.equal(matrix.exportWorking(), originalExport);
  objectives.setRange(1, { max: '' }); assert.deepEqual(matrix.snapshot().matching.map(v => v.ordinal), [2, 3]);
  objectives.reset(); assert.equal(matrix.snapshot().matching.length, 3);
});
// [utest->req~objective-ranges~1]
test('invalid ranges keep the accepted predicate; independent exact bounds accept ordinary editing forms and rational values', () => {
  const matrix = model(), o = matrix.objectives;
  o.setRange(1, { min: '+.5', max: '00.667' }); assert.deepEqual(matrix.snapshot().matching.map(v => v.ordinal), [2]);
  const accepted = o.range(1);
  for (const max of ['.1', '1e', 'NaN', 'Infinity', '1/0']) { assert.throws(() => o.setRange(1, { max })); assert.deepEqual(o.range(1), accepted); assert.deepEqual(matrix.snapshot().matching.map(v => v.ordinal), [2]); }
  o.setRange(1, { max: '' }); assert.deepEqual(o.range(1), { min: '+.5', max: '' }); assert.deepEqual(matrix.snapshot().matching.map(v => v.ordinal), [2, 3]);
  o.setRange(1, { min: '', max: '1.' }); assert.equal(matrix.snapshot().matching.length, 3);
  o.setRange(0, { min: '9.007199254740993e15' }); assert.deepEqual(matrix.snapshot().matching.map(v => v.ordinal), [2, 3]);
  o.setRange(0, { min: '1e20000' }); assert.equal(matrix.snapshot().matching.length, 0); // Huge exact exponents do not overflow to Infinity.
  matrix.resetFilters(); assert.equal(o.active().length, 0); assert.equal(matrix.snapshot().matching.length, 3);
  assert.throws(() => o.setRange(99, { min: '1' }), /Unknown captured objective/);
});
// [utest->req~objective-ranges~1]
test('unavailable values never become zero; compatible append extends observed domains without retargeting ranges', () => {
  const matrix = model([record('2'), record(undefined)]), o = matrix.objectives;
  assert.equal(o.domain(0).unavailable, 1); assert.equal(o.domain(0).min?.text, '2'); assert.equal(matrix.snapshot().matching.length, 2);
  o.setRange(0, { min: '0' }); assert.deepEqual(matrix.snapshot().matching.map(v => v.ordinal), [1]);
  o.setRange(2, { max: '10' }); assert.equal(matrix.snapshot().matching.length, 0); assert.equal(o.domain(2).unavailable, 2);
  o.setRange(2, { max: '' });
  matrix.dataset.append(association, [record('9007199254740993')]); matrix.sync();
  assert.equal(o.domain(0).max?.text, '9007199254740993'); assert.equal(o.domain(0).unavailable, 1); assert.deepEqual(o.range(0), { min: '0', max: '' });
  assert.deepEqual(matrix.snapshot().matching.map(v => v.ordinal), [1, 3]);
  const foreign = model([record('99')]); assert.throws(() => o.value(foreign.dataset.records[0]!, 0), /another captured dataset/); assert.throws(() => o.matches(foreign.dataset.records[0]!), /another captured dataset/);
  matrix.remove(matrix.dataset.records[2]!.id); assert.equal(o.domain(0).max?.text, '9007199254740993', 'observed retained bounds do not shrink with working removals');
});
// [utest->req~objective-ranges~1]
test('ranges and Select matching include off-page variants without a selection or result cap', () => {
  const matrix = model(Array.from({ length: 10001 }, (_, i) => record(String(i)))), selection = new AnalysisSelection(matrix);
  matrix.objectives.setRange(0, { min: '9990' }); selection.selectMatching();
  assert.deepEqual(selection.selected().map(v => v.ordinal), Array.from({ length: 11 }, (_, i) => i + 9991));
  assert.equal(matrix.snapshot().matching.length, 11); assert.equal(matrix.dataset.records.length, 10001);
  matrix.objectives.reset(); matrix.page(100); assert.equal(matrix.snapshot().variants[0]!.ordinal, 10001);
  matrix.objectives.setRange(0, { max: '0' }); assert.equal(matrix.snapshot().page, 0); assert.equal(matrix.snapshot().matching[0]!.ordinal, 1);
  assert.equal(selection.selected().length, 11); assert.equal(selection.membership().matching.size, 1);
});

// [utest->req~objective-ranges~1]
test('range bounds accept negative values and signed, decimal or spaced fractions while skipping unchanged edits and bumping revision on reset', () => {
  const matrix = model([record('-5', '-1/3'), record('0', '1/4'), record('5', '1/3')]), o = matrix.objectives;
  o.setRange(0, { min: '-5', max: '0' }); assert.deepEqual(matrix.snapshot().matching.map(v => v.ordinal), [1, 2]);
  o.setRange(1, { min: '-1/3', max: '-1.5e-2' }); assert.deepEqual(matrix.snapshot().matching.map(v => v.ordinal), [1]);
  o.setRange(0, { min: '', max: '' });
  o.setRange(1, { min: '0.5/2', max: '+1/3' }); assert.deepEqual(matrix.snapshot().matching.map(v => v.ordinal), [2, 3]);
  o.setRange(1, { min: '1 / 3', max: ' 1 / 3 ' }); assert.deepEqual(matrix.snapshot().matching.map(v => v.ordinal), [3]);
  const rev = o.revision;
  o.setRange(1, { min: '  1 / 3  ', max: '1 / 3' }); assert.equal(o.revision, rev, 'unchanged trimmed bounds do not bump revision');
  assert.throws(() => o.setRange(1, { min: '1/0.0' }));
  assert.throws(() => o.setRange(1, { min: '1/2/3' }));
  o.reset(); const afterReset = o.revision; o.reset();
  assert.ok(o.revision > afterReset, 'reset bumps revision even when no range was active so invalid UI drafts clear');
});
