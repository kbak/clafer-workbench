import { test } from "node:test";
import assert from "node:assert/strict";
import { chartPosition } from "../src/results/chart-scale.ts";
import { BubbleModel } from "../src/results/bubble.ts";
import { MatrixModel } from "../src/results/matrix.ts";
import { ResultDataset } from "../src/results/store.ts";
import { AnalysisSelection } from "../src/results/selection.ts";
import { decimal, rational } from "../src/results/exact.ts";
import type { Declaration, ObjectiveDeclaration } from "../src/sessions/contract.ts";
const association = { identity: { runId: 'run', documentId: 'draft', revision: 1, sourceDigest: 'source', toolchainRevision: 'pinned' }, closureDigest: 'imports' };
function fixture(rows: (string | undefined)[][], count = rows[0]!.length) {
  const declarations: Declaration[] = Array.from({ length: count }, (_, i) => ({ uid: `q${i}`, path: [`q${i}`], abstract: false, shape: { parent: null, super: null, cardinality: { min: 1, max: 1 }, groupCardinality: { min: 0, max: -1, keyword: false }, wireReference: 'int', reference: { primitive: 'int', targets: [], set: false } } }));
  const goals: ObjectiveDeclaration[] = declarations.map((d, index) => ({ index, direction: 'min', file: 'model.cfr', line: index + 1, source: `<< min ${d.uid} >>`, expression: d.uid, projection: { kind: 'reference', argument: { kind: 'name', uid: d.uid } } }));
  const data = new ResultDataset(association, { declarations, error: null });
  data.append(association, rows.map(row => ({ kind: 'instance', json: '{"elements":[' + row.slice(0, count).map((v, i) => `{"ident":"q${i}","uid":"q${i}$1","cardMin":1,"cardMax":1,"reference":"int","elements":[]${v === undefined ? '' : ',"value":' + v}}`).join(',') + ']}' })));
  const matrix = new MatrixModel(data, goals); return { matrix, bubble: new BubbleModel(matrix) };
}
// [utest->req~bubble-chart~1]
test('screen fractions subtract exact integers and fractions before approximation and handle constant/huge scales explicitly', () => {
  const min = decimal('9007199254740992'), max = decimal('9007199254740994');
  assert.equal(chartPosition(min, min, max), 0); assert.equal(chartPosition(decimal('9007199254740993'), min, max), .5); assert.equal(chartPosition(max, min, max), 1);
  assert.equal(chartPosition(rational('2/3'), rational('1/3'), decimal('1')), .5);
  assert.equal(chartPosition(decimal('-3'), decimal('-5'), decimal('-1')), .5);
  assert.equal(chartPosition(decimal('-4'), decimal('-4'), decimal('-4')), .5);
  assert.equal(chartPosition(decimal('1e200000'), decimal('0'), decimal('2e200000')), .5);
  assert.throws(() => chartPosition(decimal('1'), decimal('1'), decimal('2e200000')), /chart expansion/);
});
// [utest->req~bubble-chart~1]
test('one through five objectives retain native default assignments and the one-goal index fallback follows axis moves', () => {
  for (let count = 1; count <= 5; count++) {
    const { bubble } = fixture([['1','2','3','4','5']], count);
    assert.deepEqual(bubble.assignments, { x: 0, y: count > 1 ? 1 : 'variant', color: count > 2 ? 2 : null, size: count > 3 ? 3 : null });
  }
  const { bubble, matrix } = fixture([['7'], ['7']]);
  bubble.assign('y', 0); assert.equal(bubble.assignments.x, 'variant'); assert.equal(bubble.assignments.y, 0);
  bubble.assign('y', 'variant'); assert.equal(bubble.assignments.x, 0);
  matrix.remove(matrix.dataset.records[0]!.id); assert.equal(bubble.snapshot().domains.y!.min.text, '2', 'working removal never renumbers retained variants');
  assert.throws(() => bubble.assign('color', 'variant')); assert.throws(() => bubble.assign('x', null)); assert.throws(() => bubble.assign('size', 99));
  const noGoals = fixture([[]], 0).bubble.snapshot(); assert.equal(noGoals.points.length, 0); assert.equal(noGoals.domains.x, null);
});
// [utest->req~bubble-chart~1]
test('raw domains and encodings ignore minimize direction and filters; removal and Undo update working domains', () => {
  const { matrix, bubble } = fixture([['0','-5','0','0'], ['2','-3','1','2'], ['4','-1','2','4']]);
  const full = bubble.snapshot(); assert.deepEqual(full.points.map(p => [p.x,p.y,p.color,p.radius]), [[0,0,'rgb(255, 0, 0)',8],[.5,.5,'rgb(255, 255, 0)',12],[1,1,'rgb(0, 128, 0)',16]]);
  assert.equal(full.ghostPoints.length, 0);
  assert.deepEqual(full.points[1]!.values, { x: '2', y: '-3', color: '1', size: '2' });
  matrix.objectives.setRange(0, { min: '2' }); const narrowed = bubble.snapshot(); assert.deepEqual(narrowed.points.map(p => p.x), [.5,1]); assert.equal(narrowed.domains.x!.min.text, '0');
  assert.deepEqual(narrowed.ghostPoints.map(p => [p.variant.ordinal, p.x, p.y]), [[1, 0, 0]], 'filtered-out working variants remain ghost points on the raw working domain');
  matrix.remove(matrix.dataset.records[0]!.id); const removed = bubble.snapshot(); assert.deepEqual(removed.points.map(p => p.x), [0,1]); assert.equal(removed.ghostPoints.length, 0, 'removed variants are excluded from ghost points');
  matrix.undo(); assert.deepEqual(bubble.snapshot().points.map(p => p.x), [.5,1]); assert.equal(bubble.snapshot().ghostPoints.length, 1);
  const constant = fixture([['-4','-4','-4','-4']]).bubble.snapshot().points[0]!; assert.deepEqual([constant.x,constant.y,constant.color,constant.radius], [.5,.5,'rgb(255, 255, 0)',12]);
});
// [utest->req~bubble-chart~1]
test('unavailable assigned values stay counted and inspectable, and removing that encoding restores the same identities', () => {
  const { bubble, matrix } = fixture([['1','1',undefined], ['2','2','3']]); const first = bubble.snapshot();
  assert.equal(first.matching.length, 2); assert.equal(first.points.length, 1); assert.equal(first.unavailable[0]!.variant, matrix.dataset.records[0]); assert.match(first.unavailable[0]!.reason, /unavailable/);
  bubble.assign('color', null); assert.deepEqual(bubble.snapshot().points.map(p => p.variant), matrix.dataset.records);
});
// [utest->req~bubble-chart~1]
test('all tied and off-page records remain plotted and selectable beyond legacy rendering caps', () => {
  const { bubble, matrix } = fixture(Array.from({ length: 10001 }, (_, i) => [String(i % 7), String(i % 7)]));
  const result = bubble.snapshot(); assert.equal(result.points.length, 10001); assert.equal(new Set(result.points.map(p => p.variant.id)).size, 10001);
  const selection = new AnalysisSelection(matrix); selection.selectMatching(); matrix.objectives.setRange(0, { min: '6' });
  assert.equal(bubble.snapshot().points.length, 1428); assert.equal(selection.selected().length, 10001); assert.equal(matrix.dataset.records.length, 10001);
});
