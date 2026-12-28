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
test('numeric equality keeps empty sets and bitvector widths distinct while promoting integer/double operands', () => {
  const data = dataset([]);
  const c = (text: string, type: 'int' | 'double' = 'int'): ObjectiveProjection => ({ kind: 'constant', type, text });
  const check = (condition: ObjectiveProjection) => objectiveValue(data, data.records[0]!, goal({
    kind: 'conditional', condition, then: c('1'), otherwise: c('0'),
  }));
  const equal = (a: ObjectiveProjection, b: ObjectiveProjection) => check({ kind: 'eq', arguments: [a, b] });
  const text = (value: ReturnType<typeof check>) => { assert.equal(value.kind, 'number'); return value.text; };
  assert.equal(text(equal(c('9007199254740993'), c('9007199254740992', 'double'))), '1');
  assert.equal(text(equal(c('9007199254740993'), c('9007199254740992'))), '0');
  assert.equal(text(equal(ref, c('0', 'double'))), '0');
  const bv = (width: number): ObjectiveProjection => ({ kind: 'constant', type: 'bv', width, text: '1' });
  assert.equal(text(equal(bv(8), bv(8))), '1');
  for (const kind of ['eq', 'ne', 'in', 'not-in'] as const) {
    for (const other of [bv(16), c('1')]) {
      assert.equal(check({ kind, arguments: [bv(8), other] }).kind, 'unavailable');
    }
  }
});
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
test('leading-zero decimal constants normalize cleanly and absent unsupported or scalar-only reference types stay unavailable', () => {
  const data = dataset([]);
  const parsed = objectiveProjection({ kind: 'constant', type: 'decimal', text: '00.5' }, data.schema);
  assert.deepEqual(parsed, { kind: 'constant', type: 'decimal', text: '0.5' });
  const lit = objectiveValue(data, data.records[0]!, goal(parsed));
  assert.equal(lit.kind, 'number');
  if (lit.kind === 'number') assert.equal(compareExact(lit.exact, decimal('0.5')), 0);
  for (const type of ['double', 'string']) {
    const emptyUnsupported = dataset([], type);
    assert.equal(objectiveValue(emptyUnsupported, emptyUnsupported.records[0]!, goal(ref)).kind, 'unavailable', `${type} reference must not become 0 when absent`);
    assert.equal(objectiveValue(emptyUnsupported, emptyUnsupported.records[0]!, goal({ kind: 'sum', argument: name })).kind, 'unavailable', `sum over absent ${type} must not become 0`);
    const card = objectiveValue(emptyUnsupported, emptyUnsupported.records[0]!, goal({ kind: 'cardinality', argument: name }));
    assert.equal(card.kind, 'number', `cardinality over ${type} remains supported`);
  }
  const emptyBv = dataset([], 'bv8');
  assert.equal(objectiveValue(emptyBv, emptyBv.records[0]!, goal(ref)).kind, 'unavailable', 'absent scalar bv8 extraction stays unavailable');
  const emptyBvSum = objectiveValue(emptyBv, emptyBv.records[0]!, goal({ kind: 'sum', argument: name }));
  assert.equal(emptyBvSum.kind === 'number' ? emptyBvSum.text : '', '0', 'sum over absent bv8 uses zero bitvector identity');
  const emptyBvProd = objectiveValue(emptyBv, emptyBv.records[0]!, goal({ kind: 'product', argument: name }));
  assert.equal(emptyBvProd.kind === 'number' ? emptyBvProd.text : '', '1', 'product over absent bv8 uses unit bitvector identity');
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

// [utest->req~objective-values~1]
test('bitvector objectives preserve width-specific wrapping and reject cross-width/non-bv mixing; double objectives stay unavailable while double subexpressions in real retain binary64 rounding', () => {
  const bvData = dataset([
    JSON.stringify({ type: 'bv', width: 8, hex: '0xc8', unsigned: '200' }),
    JSON.stringify({ type: 'bv', width: 8, hex: '0xc8', unsigned: '200' }),
  ], 'bv8');
  const bvConst = (text: string, width = 8): ObjectiveProjection => ({ kind: 'constant', type: 'bv', width, text });
  const evalBv = (p: ObjectiveProjection, ds = bvData) => objectiveValue(ds, ds.records[0]!, goal(objectiveProjection(p, ds.schema)));

  assert.equal(evalBv({ kind: 'add', arguments: [bvConst('255'), bvConst('1')] }).kind === 'number' ? (evalBv({ kind: 'add', arguments: [bvConst('255'), bvConst('1')] }) as any).text : '', '0');
  assert.equal((evalBv({ kind: 'subtract', arguments: [bvConst('1'), bvConst('2')] }) as any).text, '255');
  assert.equal((evalBv({ kind: 'negate', argument: bvConst('1') }) as any).text, '255');
  assert.equal((evalBv({ kind: 'multiply', arguments: [bvConst('16'), bvConst('16')] }) as any).text, '0');
  assert.equal((evalBv({ kind: 'divide', arguments: [bvConst('7'), bvConst('2')] }) as any).text, '3');
  assert.equal((evalBv({ kind: 'modulo', arguments: [bvConst('7'), bvConst('2')] }) as any).text, '1');
  assert.equal((evalBv({ kind: 'sum', argument: name }) as any).text, '144');
  assert.equal((evalBv({ kind: 'product', argument: name }) as any).text, '64');
  // Reject implicit mixing of different bit widths or bitvectors with ints.
  assert.equal(evalBv({ kind: 'add', arguments: [bvConst('1', 8), bvConst('1', 16)] }).kind, 'unavailable');
  assert.equal(evalBv({ kind: 'add', arguments: [bvConst('1', 8), { kind: 'constant', type: 'int', text: '1' }] }).kind, 'unavailable');
  assert.equal(evalBv({ kind: 'divide', arguments: [bvConst('7'), bvConst('0')] }).kind, 'unavailable');

  // Top-level double objectives stay unavailable; binary64 subexpressions inside real keep binary64 rounding before promotion.
  const decls: Declaration[] = [
    { uid: 'r', path: ['r'], abstract: false, shape: { parent: null, super: null, cardinality: { min: 1, max: 1 }, groupCardinality: { min: 0, max: -1, keyword: false }, wireReference: 'real', reference: { primitive: 'real', targets: [], set: false } } },
    { uid: 'x', path: ['x'], abstract: false, shape: { parent: null, super: null, cardinality: { min: 1, max: 1 }, groupCardinality: { min: 0, max: -1, keyword: false }, wireReference: 'double', reference: { primitive: 'double', targets: [], set: false } } },
    { uid: 'y', path: ['y'], abstract: false, shape: { parent: null, super: null, cardinality: { min: 1, max: 1 }, groupCardinality: { min: 0, max: -1, keyword: false }, wireReference: 'double', reference: { primitive: 'double', targets: [], set: false } } },
  ];
  const rdData = new ResultDataset(association, { declarations: decls, error: null });
  rdData.append(association, [{ kind: 'instance', json: JSON.stringify({ elements: [
    { ident: 'r', uid: 'r$0', cardMin: 1, cardMax: 1, reference: 'real', value: { type: 'real', exact: '0' }, elements: [] },
    { ident: 'x', uid: 'x$0', cardMin: 1, cardMax: 1, reference: 'double', value: 9007199254740992, elements: [] },
    { ident: 'y', uid: 'y$0', cardMin: 1, cardMax: 1, reference: 'double', value: 1, elements: [] },
  ] }) }]);
  const rRef: ObjectiveProjection = { kind: 'reference', argument: { kind: 'name', uid: 'r' } };
  const xRef: ObjectiveProjection = { kind: 'reference', argument: { kind: 'name', uid: 'x' } };
  const yRef: ObjectiveProjection = { kind: 'reference', argument: { kind: 'name', uid: 'y' } };
  const topDouble = objectiveValue(rdData, rdData.records[0]!, goal({ kind: 'add', arguments: [xRef, yRef] }));
  assert.equal(topDouble.kind, 'unavailable');
  if (topDouble.kind === 'unavailable') assert.match(topDouble.reason, /Double objectives are not supported/i);
  const roundedInReal = objectiveValue(rdData, rdData.records[0]!, goal({ kind: 'add', arguments: [rRef, { kind: 'add', arguments: [xRef, yRef] }] }));
  assert.equal(roundedInReal.kind, 'number');
  if (roundedInReal.kind === 'number') assert.equal(roundedInReal.text, '9007199254740992');
});
