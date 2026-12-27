import { test } from "node:test";
import assert from "node:assert/strict";
import { AnalysisSelection, compareRow } from "../src/results/selection.ts";
import { MatrixModel } from "../src/results/matrix.ts";
import { ResultDataset } from "../src/results/store.ts";
import type { Declaration } from "../src/sessions/contract.ts";
import type { SolutionRecord } from "../src/toolchain/contract.ts";
const association = { identity: { runId: 'run', documentId: 'draft', revision: 1, sourceDigest: 'source', toolchainRevision: 'pinned' }, closureDigest: 'imports' };
const decl = (uid: string, parent: string | null = null, type: string | null = null): Declaration => ({ uid, path: parent ? [parent, uid] : [uid], abstract: false, shape: { parent, super: null, cardinality: { min: 0, max: -1 }, groupCardinality: { min: 0, max: -1, keyword: false }, reference: type ? { primitive: type, targets: [], set: true } : null, wireReference: type } });
function record(values: (string | undefined)[], type = 'real'): SolutionRecord {
  return { kind: 'instance', json: '{"elements":[' + values.map((v, i) => `{"ident":"n","uid":"n$${i}","cardMin":0,"cardMax":-1,"reference":"${type}","elements":[]${v === undefined ? '' : ',"value":' + (type === 'real' ? JSON.stringify({ type: 'real', exact: v }) : type === 'string' ? JSON.stringify(v) : v)}}`).join(',') + ']}' };
}
function model(records: SolutionRecord[], type = 'real') { const data = new ResultDataset(association, { declarations: [decl('n', null, type)], error: null }); data.append(association, records); return new MatrixModel(data); }
// [utest->req~analysis-selection~1]
test('selection has no page cap and remains distinct from matching, working removal, sorting and original export', () => {
  const records = Array.from({ length: 10_001 }, (_, i) => record([String(i)])), matrix = model(records), selection = new AnalysisSelection(matrix), key = matrix.rows()[0]!.key;
  selection.selectMatching(); assert.equal(selection.selected().length, 10_001);
  matrix.setFilter(key, { min: '9999' }); matrix.sort(key, 'descending'); matrix.page(1);
  assert.equal(selection.selected().length, 10_001); assert.equal(selection.membership().matching.size, 2);
  selection.clear(); selection.set(matrix.dataset.records[10_000]!.id, true); selection.set(matrix.dataset.records[0]!.id, true);
  matrix.remove(matrix.dataset.records[0]!.id); assert.equal(selection.membership().working.size, 10_000);
  assert.equal(selection.exportSelected(), records[0]!.json + '\n' + records[10_000]!.json + '\n');
  matrix.undo(); assert.equal(selection.selected().length, 2); assert.equal(matrix.filter(key).min, '9999');
  matrix.dataset.append(association, [record(['10001'])]); matrix.sync(); assert.equal(selection.selected().length, 2);
  selection.selectMatching(); assert.deepEqual(selection.selected().map(v => v.ordinal), [1, 10000, 10001, 10002]);
  assert.throws(() => selection.set('other-run', true)); assert.throws(() => selection.hover('other-run'));
  selection.clear(); assert.equal(matrix.dataset.records.length, 10_002); assert.equal(matrix.filter(key).min, '9999');
});
// [utest->req~analysis-selection~1]
test('comparison preserves exact numeric equality, occurrence multiplicity, unknown values and literal strings', () => {
  const matrix = model([record(['1/3', '2']), record(['2', '2/6']), record(['1/3']), record(['9007199254740992']), record(['9007199254740993']), record([undefined, '2']), record(['1', '2'])]);
  const row = matrix.rows()[0]!, rs = matrix.dataset.records;
  assert.equal(compareRow(matrix, row, [rs[0]!, rs[1]!]), 'common');
  assert.equal(compareRow(matrix, row, [rs[0]!, rs[2]!]), 'different');
  assert.equal(compareRow(matrix, row, [rs[3]!, rs[4]!]), 'different');
  assert.equal(compareRow(matrix, row, [rs[5]!, rs[6]!]), 'unresolved', 'unknown slots can match known values without manufacturing a difference');
  const missingFirst = model([record([undefined]), record(['1']), record(['2'])]);
  assert.equal(compareRow(missingFirst, missingFirst.rows()[0]!, missingFirst.dataset.records), 'different', 'an unknown first record cannot conceal later known differences');
  const incompatible = model([record(['1', undefined]), record(['2', undefined]), record(['3', undefined])]);
  assert.equal(compareRow(incompatible, incompatible.rows()[0]!, incompatible.dataset.records), 'different', 'pairwise-compatible unknown slots do not establish one common multiset');
  const strings = model([record(['é'], 'string'), record(['e\u0301'], 'string'), record(['a; b'], 'string'), record(['a', 'b'], 'string')], 'string');
  assert.equal(compareRow(strings, strings.rows()[0]!, strings.dataset.records.slice(0, 2)), 'different', 'locale collation cannot stand in for exact text equality');
  assert.equal(compareRow(strings, strings.rows()[0]!, strings.dataset.records.slice(2)), 'different');
});
// [utest->req~analysis-selection~1]
test('comparison includes hidden deep paths and selected records beyond the first page; state is run-local', () => {
  const declarations = [decl('Root'), ...Array.from({ length: 100 }, (_, i) => decl('f' + i, 'Root'))];
  const element = (uid: string, elements: unknown[] = []) => ({ ident: uid.split('$')[0], uid, cardMin: 0, cardMax: -1, elements });
  const records = Array.from({ length: 102 }, (_, i): SolutionRecord => ({ kind: 'instance', json: JSON.stringify({ elements: [element('Root$0', i === 101 ? [element('f99$0')] : [])] }) }));
  const dataset = new ResultDataset(association, { declarations, error: null }); dataset.append(association, records);
  const matrix = new MatrixModel(dataset), selection = new AnalysisSelection(matrix); selection.selectMatching();
  matrix.collapseAll(); matrix.search('Root'); matrix.showDistinct(true);
  const comparison = selection.comparison(); assert.equal(comparison.length, 101); assert.equal(comparison.find(r => r.row.names.join('/') === 'Root/f99')!.kind, 'different');
  const changes: string[] = []; selection.subscribe(change => changes.push(change)); selection.hover(dataset.records[101]!.id); assert.equal(selection.hovered, dataset.records[101]!.id); selection.hover(null); assert.deepEqual(changes, ['hover', 'hover']);
  const independent = new AnalysisSelection(new MatrixModel(dataset)); assert.equal(independent.selected().length, 0); assert.equal(independent.hovered, null);
});
