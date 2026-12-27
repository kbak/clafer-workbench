import { test } from "node:test";
import assert from "node:assert/strict";
import { objectiveProjection, objectiveValue } from "../src/results/objectives.ts";
import { ResultDataset } from "../src/results/store.ts";
import { compareExact, decimal } from "../src/results/exact.ts";
import type { Declaration, ObjectiveDeclaration, ObjectiveProjection } from "../src/sessions/contract.ts";
const association = { identity: { runId: 'run', documentId: 'draft', revision: 1, sourceDigest: 'source', toolchainRevision: 'pinned' }, closureDigest: 'imports' };
function dataset(values: (string | undefined)[], type = 'int') {
  const declaration: Declaration = { uid: 'n', path: ['n'], abstract: false, shape: { parent: null, super: null, cardinality: { min: 0, max: -1 }, groupCardinality: { min: 0, max: -1, keyword: false }, wireReference: type, reference: { primitive: type, targets: [], set: false } } };
  const data = new ResultDataset(association, { declarations: [declaration], error: null });
  data.append(association, [{ kind: 'instance', json: '{"elements":[' + values.map((value, i) => `{"ident":"n","uid":"n$${i}","cardMin":0,"cardMax":-1,"reference":"${type}","elements":[]${value === undefined ? '' : ',"value":' + value}}`).join(',') + ']}' }]); return data;
}
const goal = (projection: ObjectiveProjection): ObjectiveDeclaration => ({ index: 0, direction: 'max', source: 'captured', expression: 'native', file: 'model.cfr', line: 1, projection });
const name: ObjectiveProjection = { kind: 'name', uid: 'n' }, ref: ObjectiveProjection = { kind: 'reference', argument: name };
// [utest->req~objective-values~1]
test('projection validation binds native UIDs, freezes nested operands and rejects unknown forms', () => {
  const data = dataset(['1']); const parsed = objectiveProjection({ kind: 'add', arguments: [ref, { kind: 'constant', type: 'int', text: '2' }] }, data.schema);
  assert.ok(Object.isFrozen(parsed)); assert.ok(Object.isFrozen((parsed as any).arguments)); assert.ok(Object.isFrozen((parsed as any).arguments[0].argument));
  for (const bad of [{ kind: 'name', uid: 'another-source' }, { kind: 'add', arguments: [] }, { kind: 'constant', type: 'int', text: '1.5' }, { kind: 'evaluate-code', text: 'alert(1)' }]) assert.throws(() => objectiveProjection(bad, data.schema));
});
// [utest->req~objective-values~1]
test('missing and opaque values stay unavailable while genuinely empty sets are zero; exact values and foreign records never get rounded or substituted', () => {
  const missing = dataset([undefined]); assert.equal(objectiveValue(missing, missing.records[0]!, goal(ref)).kind, 'unavailable');
  const empty = dataset([]), zero = objectiveValue(empty, empty.records[0]!, goal(ref)); assert.equal(zero.kind, 'number'); if (zero.kind === 'number') assert.equal(zero.text, '0'); assert.ok(Object.isFrozen(zero));
  const huge = dataset(['9007199254740992', '9007199254740993']); const sum = objectiveValue(huge, huge.records[0]!, goal(ref)); assert.equal(sum.kind, 'number'); if (sum.kind === 'number') assert.equal(sum.text, '18014398509481985');
  const special = dataset([JSON.stringify({ type: 'real', exact: '(root-obj (+ (^ x 2) (- 2)) 2)' })], 'real'); assert.equal(objectiveValue(special, special.records[0]!, goal(ref)).kind, 'unavailable');
  const giant = dataset(['1e20000'], 'decimal'), value = objectiveValue(giant, giant.records[0]!, goal(ref)); assert.equal(value.kind, 'number'); if (value.kind === 'number') assert.equal(compareExact(value.exact, decimal('1e20000')), 0);
  const expanded = objectiveValue(giant, giant.records[0]!, goal({ kind: 'add', arguments: [ref, { kind: 'constant', type: 'int', text: '1' }] })); assert.equal(expanded.kind, 'unavailable');
  assert.equal(objectiveValue(empty, huge.records[0]!, goal(ref)).kind, 'unavailable');
});

// [utest->req~objective-values~1]
test('leading-zero decimal constants normalize cleanly and absent unsupported reference types stay unavailable rather than becoming zero', () => {
  const data = dataset([]);
  const parsed = objectiveProjection({ kind: 'constant', type: 'decimal', text: '00.5' }, data.schema);
  assert.deepEqual(parsed, { kind: 'constant', type: 'decimal', text: '0.5' });
  const lit = objectiveValue(data, data.records[0]!, goal(parsed));
  assert.equal(lit.kind, 'number');
  if (lit.kind === 'number') assert.equal(compareExact(lit.exact, decimal('0.5')), 0);
  for (const type of ['bv8', 'double', 'string']) {
    const emptyUnsupported = dataset([], type);
    assert.equal(objectiveValue(emptyUnsupported, emptyUnsupported.records[0]!, goal(ref)).kind, 'unavailable', `${type} reference must not become 0 when absent`);
    assert.equal(objectiveValue(emptyUnsupported, emptyUnsupported.records[0]!, goal({ kind: 'sum', argument: name })).kind, 'unavailable', `sum over absent ${type} must not become 0`);
    const card = objectiveValue(emptyUnsupported, emptyUnsupported.records[0]!, goal({ kind: 'cardinality', argument: name }));
    assert.equal(card.kind, 'number', `cardinality over ${type} remains supported`);
  }
});
