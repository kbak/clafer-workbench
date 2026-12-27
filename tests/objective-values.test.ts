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

// [utest->req~objective-values~1]
test('expanded arithmetic, product, min/max, set operations and conditionals preserve exact semantics and explicit exclusions', () => {
  const data = dataset(['-7', '2']);
  const c = (n: string, type: 'int' | 'decimal' = 'int'): ObjectiveProjection => ({ kind: 'constant', type, text: n });
  const evalExpr = (p: ObjectiveProjection, ds = data) => objectiveValue(ds, ds.records[0]!, goal(objectiveProjection(p, ds.schema)));

  // Negation, subtraction (left-associative), multiplication, truncated integer division and remainder.
  const neg = evalExpr({ kind: 'negate', argument: c('-7') });
  assert.equal(neg.kind === 'number' ? neg.text : '', '7');
  const sub = evalExpr({ kind: 'subtract', arguments: [c('-7'), c('2'), c('1')] });
  assert.equal(sub.kind === 'number' ? sub.text : '', '-10');
  const mul = evalExpr({ kind: 'multiply', arguments: [c('-7'), c('2'), c('3')] });
  assert.equal(mul.kind === 'number' ? mul.text : '', '-42');
  for (const [a, b, q, r] of [['7', '2', '3', '1'], ['-7', '2', '-3', '-1'], ['7', '-2', '-3', '1'], ['-7', '-2', '3', '-1']]) {
    const div = evalExpr({ kind: 'divide', arguments: [c(a!), c(b!)] });
    const mod = evalExpr({ kind: 'modulo', arguments: [c(a!), c(b!)] });
    assert.equal(div.kind === 'number' ? div.text : '', q);
    assert.equal(mod.kind === 'number' ? mod.text : '', r);
  }
  // Division and modulo by zero stay explicitly unavailable.
  assert.equal(evalExpr({ kind: 'divide', arguments: [c('7'), c('0')] }).kind, 'unavailable');
  assert.equal(evalExpr({ kind: 'modulo', arguments: [c('7'), c('0')] }).kind, 'unavailable');

  // Product keeps head occurrences and empty product is 1.
  const repeated = dataset(['3', '3']);
  const prod = evalExpr({ kind: 'product', argument: name }, repeated);
  assert.equal(prod.kind === 'number' ? prod.text : '', '9');
  const unionProd = evalExpr({ kind: 'product', argument: { kind: 'union', arguments: [name, name] } }, repeated);
  assert.equal(unionProd.kind === 'number' ? unionProd.text : '', '81');
  const emptyProd = evalExpr({ kind: 'product', argument: name }, dataset([]));
  assert.equal(emptyProd.kind === 'number' ? emptyProd.text : '', '1');

  // Min, max, difference and intersection.
  const mn = evalExpr({ kind: 'min', argument: ref });
  const mx = evalExpr({ kind: 'max', argument: ref });
  assert.equal(mn.kind === 'number' ? mn.text : '', '-7');
  assert.equal(mx.kind === 'number' ? mx.text : '', '2');
  const emptyMin = evalExpr({ kind: 'min', argument: ref }, dataset([]));
  assert.equal(emptyMin.kind === 'number' ? emptyMin.text : '', '0');
  const diff = evalExpr({ kind: 'difference', arguments: [ref, c('-7')] });
  assert.equal(diff.kind === 'number' ? diff.text : '', '2');
  const inter = evalExpr({ kind: 'intersection', arguments: [ref, c('-7')] });
  assert.equal(inter.kind === 'number' ? inter.text : '', '-7');

  // Conditionals with quantifiers, set equality/membership (no empty-to-zero coercion on =), and numeric comparisons.
  const cond1 = evalExpr({ kind: 'conditional', condition: { kind: 'quantify', quantifier: 'some', argument: name }, then: c('10'), otherwise: c('20') });
  assert.equal(cond1.kind === 'number' ? cond1.text : '', '10');
  const emptyEqZero = evalExpr({ kind: 'conditional', condition: { kind: 'eq', arguments: [ref, c('0')] }, then: c('10'), otherwise: c('20') }, dataset([]));
  assert.equal(emptyEqZero.kind === 'number' ? emptyEqZero.text : '', '20', 'empty set does not equal {0} under set equality');
  const emptyLtOne = evalExpr({ kind: 'conditional', condition: { kind: 'lt', arguments: [ref, c('1')] }, then: c('10'), otherwise: c('20') }, dataset([]));
  assert.equal(emptyLtOne.kind === 'number' ? emptyLtOne.text : '', '10', 'numeric < coerces empty set to scalar 0');

  // Fixed-point decimal multiplication, division, product and modulo stay explicitly unavailable even when absent.
  const decEmpty = dataset([], 'decimal');
  for (const proj of [
    { kind: 'multiply', arguments: [c('0.1', 'decimal'), c('0.1', 'decimal')] },
    { kind: 'divide', arguments: [c('1.0', 'decimal'), c('3.0', 'decimal')] },
    { kind: 'multiply', arguments: [ref, c('2')] },
    { kind: 'product', argument: name },
    { kind: 'modulo', arguments: [ref, c('2')] },
  ] as ObjectiveProjection[]) {
    assert.equal(evalExpr(proj, decEmpty).kind, 'unavailable');
  }
  // Exact decimal negation and subtraction remain supported.
  const decSub = evalExpr({ kind: 'subtract', arguments: [c('0.1', 'decimal'), c('0.4', 'decimal')] }, decEmpty);
  assert.equal(decSub.kind, 'number');
  if (decSub.kind === 'number') assert.equal(compareExact(decSub.exact, decimal('-0.3')), 0);
  // Invalid operand counts are rejected by projection validation.
  for (const bad of [
    { kind: 'modulo', arguments: [c('1'), c('2'), c('3')] },
    { kind: 'quantify', quantifier: 'all', argument: name },
    { kind: 'conditional', condition: name, then: c('1') },
  ]) assert.throws(() => objectiveProjection(bad, data.schema));
});
