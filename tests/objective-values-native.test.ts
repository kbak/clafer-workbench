import { test } from "node:test";
import assert from "node:assert/strict";
import { ClaferToolchain, installationFromRoot } from "../server/toolchain.ts";
import { ResultDataset } from "../src/results/store.ts";
import { objectiveValue } from "../src/results/objectives.ts";
import { compareExact, decimal, rational } from "../src/results/exact.ts";
const native = new ClaferToolchain(installationFromRoot(process.env.CLAFER_TOOLCHAIN_ROOT!));
// [utest->req~objective-values~1]
test('Z3 mixed integer/double equality and numeric sets convert before matching and deduplication', async () => {
  const cases = [
    ['if i = d then 1 else 0', '1'],
    ['if i != d then 1 else 0', '0'],
    ['if i in d then 1 else 0', '1'],
    ['if i not in d then 1 else 0', '0'],
    ['if d = i then 1 else 0', '1'],
    ['if (i ++ j) = d then 1 else 0', '1'],
    ['#(i ++ d)', '1'],
    ['#(i & d)', '1'],
    ['#(i -- d)', '0'],
    ['#(d -- i)', '0'],
    ['#(if flag then i ++ j else d)', '1'],
    ['if e = d then 1 else 0', '0'],
    ['if e in d then 1 else 0', '1'],
    ['if i = r then 1 else 0', '0'],
    ['if i = j then 1 else 0', '0'],
    ['if i < d then 1 else 0', '0'],
  ] as const;
  const text = [
    'i -> int = 9007199254740993', 'j -> int = 9007199254740992',
    'd -> double = 9007199254740992', 'r -> real = 9007199254740992',
    'e -> int 0', 'flag',
    ...cases.map(([expression], index) => `expected${index} -> int = ${expression}`),
    ...cases.map(([expression]) => `<< max (${expression}) >>`),
  ].join('\n') + '\n';
  const { dataset, goals } = await solve(text, 'z3'), variant = dataset.records[0]!;
  assert.equal(goals.length, cases.length);
  for (const [index, [expression, expected]] of cases.entries()) {
    const helper = variant.states[0]!.nodes.find(n => dataset.schema.declaration(n.declarationUid).path.at(-1) === `expected${index}`)!.value;
    const projected = objectiveValue(dataset, variant, goals[index]!);
    assert.equal(helper.kind, 'number', expression);
    assert.equal(projected.kind, 'number', projected.kind === 'unavailable' ? projected.reason : expression);
    if (helper.kind === 'number' && projected.kind === 'number') {
      assert.equal(compareExact(helper.exact, decimal(expected)), 0, `native oracle: ${expression}`);
      assert.equal(compareExact(projected.exact, helper.exact), 0, `projection: ${expression}`);
    }
  }
});
async function solve(text: string, backend: 'choco' | 'z3', imports: Record<string, string> = {}) {
  const result = await native.solve({ documentId: 'draft', revision: 1, entry: 'Model.cfr', files: { ...imports, 'Model.cfr': text } }, { tool: 'optimize', backend, scope: 5, limit: 1 });
  assert.equal(result.process.code, 0, result.process.stderr || result.process.stdout); assert.ok(result.records.length, result.process.stdout);
  const association = { identity: result.identity, closureDigest: result.closure!.digest };
  const dataset = new ResultDataset(association, result.declarations!); dataset.append(association, result.records);
  return { dataset, goals: result.declarations!.objectives!, result };
}
for (const backend of ['choco', 'z3'] as const) {
  // [utest->req~objective-values~1]
  test(`${backend}: native repeated references distinguish numeric extraction, explicit sums, union occurrences and cardinality`, async () => {
    const text = 'a ->> int 2\n[ a = 2 ]\nscalarExpected -> int = a\nsumExpected -> int = sum a\nunionExpected -> int = sum (a ++ a)\n<< max a >>\n<< min sum a >>\n<< max sum (a ++ a) >>\n<< min #a >>\n';
    const { dataset, goals } = await solve(text, backend), variant = dataset.records[0]!;
    assert.equal(goals.length, 4);
    const values = goals.map(g => objectiveValue(dataset, variant, g));
    for (let i = 0; i < values.length; i++) { const value = values[i]!; assert.equal(value.kind, 'number', value.kind === 'unavailable' ? value.reason : ''); if (value.kind === 'number') assert.equal(compareExact(value.exact, decimal(['2', '4', '8', '2'][i]!)), 0); }
    for (const [name, index] of [['scalarExpected', 0], ['sumExpected', 1], ['unionExpected', 2]] as const) {
      const helper = variant.states[0]!.nodes.find(n => dataset.schema.declaration(n.declarationUid).path.at(-1) === name)!.value, projected = values[index]!;
      assert.equal(helper.kind, 'number'); if (helper.kind === 'number' && projected.kind === 'number') assert.equal(compareExact(helper.exact, projected.exact), 0, 'compiler-derived helper independently checks the projection');
    }
    assert.ok(Object.isFrozen(goals[0]!.projection)); assert.ok(Object.isFrozen((goals[0]!.projection as any).argument));
  });
  // [utest->req~objective-values~1]
  test(`${backend}: imported and nested globally qualified goals resolve native identities and direct addition preserves operand contributions`, async () => {
    const imported = 'Container\n  n -> int = 3\n  << max Container.n >>\n';
    const text = '//# OPTIONS --import goals.cfr\nexpected -> int = Container.n + Container.n + 2\nRoot {\n  << min (Container.n + Container.n + 2) >>\n}\n';
    const { dataset, goals } = await solve(text, backend, { 'goals.cfr': imported });
    assert.deepEqual(goals.map(g => g.direction), ['max', 'min']);
    assert.match(goals[0]!.file, /goals\.cfr$/); assert.match(goals[1]!.file, /Model\.cfr$/);
    for (const [i, expected] of ['3', '8'].entries()) {
      const value = objectiveValue(dataset, dataset.records[0]!, goals[i]!);
      assert.equal(value.kind, 'number', value.kind === 'unavailable' ? value.reason : '');
      if (value.kind === 'number') assert.equal(compareExact(value.exact, decimal(expected)), 0);
    }
    const helper = dataset.records[0]!.states[0]!.nodes.find(n => dataset.schema.declaration(n.declarationUid).path.at(-1) === 'expected')!.value;
    assert.equal(helper.kind, 'number'); if (helper.kind === 'number') assert.equal(compareExact(helper.exact, decimal('8')), 0);
  });
  // [utest->req~objective-values~1]
  test(`${backend}: inheritance, reference and parent navigation use captured native identities`, async () => {
    const { dataset, goals } = await solve('abstract Base\n  score -> int = 3\n  child\nThing : Base\nchosen -> Base\n<< max Thing.score >>\n<< min chosen.score >>\n<< max Thing.child.parent.score >>\n', backend);
    for (const goal of goals) { const value = objectiveValue(dataset, dataset.records[0]!, goal); assert.equal(value.kind, 'number', value.kind === 'unavailable' ? value.reason : ''); if (value.kind === 'number') assert.equal(compareExact(value.exact, decimal('3')), 0); }
  });
}
// [utest->req~objective-values~1]
test('native exact integers, decimals and rational reals retain their mathematical values and unsupported expressions stay explicit', async () => {
  const { dataset, goals } = await solve('whole -> int = 9007199254740993\nx ->> decimal 2\n[ x = 0.1 ]\nratio -> real\n[ ratio * 3 = 1 ]\nempty -> int 0\n<< max whole >>\n<< min sum x >>\n<< max ratio >>\n<< min empty >>\n<< max (sum i : whole where i >= 0 | i) >>\n', 'z3');
  for (const [i, expected] of ['9007199254740993', '1/5', '1/3', '0'].entries()) {
    const value = objectiveValue(dataset, dataset.records[0]!, goals[i]!); assert.equal(value.kind, 'number', value.kind === 'unavailable' ? value.reason : '');
    if (value.kind === 'number') assert.equal(compareExact(value.exact, expected.includes('/') ? rational(expected) : decimal(expected)), 0);
  }
  const unsupported = objectiveValue(dataset, dataset.records[0]!, goals[4]!); assert.equal(unsupported.kind, 'unavailable'); if (unsupported.kind === 'unavailable') assert.match(unsupported.reason, /not yet available/);
  const other = new ResultDataset(dataset.association, { declarations: dataset.schema.declarations, error: null }); // Must not bind a foreign record to a same-shaped schema.
  assert.equal(objectiveValue(other, dataset.records[0]!, goals[0]!).kind, 'unavailable');
});

for (const backend of ['choco', 'z3'] as const) {
  // [utest->req~objective-values~1]
  test(`${backend}: native negation, subtraction, int mul/div/mod, product, min/max, set ops and conditionals match compiler helpers`, async () => {
    const text = [
      'abstract Item',
      'A : Item',
      'B : Item',
      'a -> int = -7',
      'b -> int = 2',
      'c -> int = -2',
      'p ->> int 2',
      '[ p = 3 ]',
      'e -> int 0',
      'flag ?',
      '[ flag ]',
      'hNeg -> int = -a',
      'hSub -> int = a - b - 1',
      'hMul -> int = a * b * 3',
      'hDivNeg -> int = a / b',
      'hModNeg -> int = a % b',
      'hDivBoth -> int = a / c',
      'hModPosDivNeg -> int = 7 % c',
      'hProd -> int = product p',
      'hProdUnion -> int = product (p ++ p)',
      'hProdEmpty -> int = product e',
      'hMin -> int = min (a ++ b ++ c)',
      'hMax -> int = max (a ++ b ++ c)',
      'hDiff -> int = #(Item -- A)',
      'hInter -> int = #(Item & A)',
      'hCond -> int = if flag && a < b then b * 5 else 0',
      '<< max (-a) >>',
      '<< min (a - b - 1) >>',
      '<< max (a * b * 3) >>',
      '<< min (a / b) >>',
      '<< max (a % b) >>',
      '<< min (a / c) >>',
      '<< max (7 % c) >>',
      '<< max (product p) >>',
      '<< min (product (p ++ p)) >>',
      '<< max (product e) >>',
      '<< min (min (a ++ b ++ c)) >>',
      '<< max (max (a ++ b ++ c)) >>',
      '<< max #(Item -- A) >>',
      '<< min #(Item & A) >>',
      '<< max (if flag && a < b then b * 5 else 0) >>',
    ].join('\n') + '\n';
    const { dataset, goals } = await solve(text, backend), variant = dataset.records[0]!;
    const helpers = ['hNeg', 'hSub', 'hMul', 'hDivNeg', 'hModNeg', 'hDivBoth', 'hModPosDivNeg', 'hProd', 'hProdUnion', 'hProdEmpty', 'hMin', 'hMax', 'hDiff', 'hInter', 'hCond'];
    assert.equal(goals.length, helpers.length);
    for (let i = 0; i < helpers.length; i++) {
      const expected = variant.states[0]!.nodes.find(n => dataset.schema.declaration(n.declarationUid).path.at(-1) === helpers[i])!.value;
      const actual = objectiveValue(dataset, variant, goals[i]!);
      assert.equal(expected.kind, 'number', helpers[i]);
      assert.equal(actual.kind, 'number', `${backend} ${helpers[i]}: ${actual.kind === 'unavailable' ? actual.reason : ''}`);
      if (expected.kind === 'number' && actual.kind === 'number') {
        assert.equal(compareExact(actual.exact, expected.exact), 0, `${backend} ${helpers[i]} expected ${expected.text}, got ${actual.text}`);
      }
    }
  });

  // [utest->req~objective-values~1]
  test(`${backend}: decimal subtraction/negation match native values while scale-dependent decimal multiplication stays unavailable`, async () => {
    const text = 'x -> decimal = 0.1\ny -> decimal = 0.3\nhNeg -> decimal = -x\nhSub -> decimal = x - y\nhMul -> decimal = x * x\n<< min (-x) >>\n<< max (x - y) >>\n<< max (x * x) >>\n';
    const { dataset, goals } = await solve(text, backend), variant = dataset.records[0]!;
    const hNeg = variant.states[0]!.nodes.find(n => dataset.schema.declaration(n.declarationUid).path.at(-1) === 'hNeg')!.value;
    const hSub = variant.states[0]!.nodes.find(n => dataset.schema.declaration(n.declarationUid).path.at(-1) === 'hSub')!.value;
    const hMul = variant.states[0]!.nodes.find(n => dataset.schema.declaration(n.declarationUid).path.at(-1) === 'hMul')!.value;
    // Counterexample proof: native Choco/Z3 fixed-point scale rounds 0.1 * 0.1 to 0.0 (not 0.01), so decimal mul must remain unavailable.
    assert.equal(hMul.kind, 'number');
    if (hMul.kind === 'number') assert.equal(compareExact(hMul.exact, decimal('0')), 0);
    const negVal = objectiveValue(dataset, variant, goals[0]!);
    const subVal = objectiveValue(dataset, variant, goals[1]!);
    const mulVal = objectiveValue(dataset, variant, goals[2]!);
    assert.equal(negVal.kind, 'number'); assert.equal(subVal.kind, 'number');
    if (negVal.kind === 'number' && hNeg.kind === 'number') assert.equal(compareExact(negVal.exact, hNeg.exact), 0);
    if (subVal.kind === 'number' && hSub.kind === 'number') assert.equal(compareExact(subVal.exact, hSub.exact), 0);
    assert.equal(mulVal.kind, 'unavailable');
    if (mulVal.kind === 'unavailable') assert.match(mulVal.reason, /decimal scale/i);
  });
}

// [utest->req~objective-values~1]
test('Z3 exact rational real arithmetic (negate, subtract, multiply, divide) matches compiler helpers', async () => {
  const text = 'a -> real\n[ a * 3 = 1 ]\nb -> real\n[ b * 2 = -1 ]\nhSub -> real = a - b\nhMul -> real = a * b\nhDiv -> real = a / b\n<< max (a - b) >>\n<< min (a * b) >>\n<< max (a / b) >>\n';
  const { dataset, goals } = await solve(text, 'z3'), variant = dataset.records[0]!;
  for (const [i, name, expected] of [[0, 'hSub', '5/6'], [1, 'hMul', '-1/6'], [2, 'hDiv', '-2/3']] as const) {
    const helper = variant.states[0]!.nodes.find(n => dataset.schema.declaration(n.declarationUid).path.at(-1) === name)!.value;
    const actual = objectiveValue(dataset, variant, goals[i]!);
    assert.equal(actual.kind, 'number', actual.kind === 'unavailable' ? actual.reason : '');
    if (actual.kind === 'number' && helper.kind === 'number') {
      assert.equal(compareExact(actual.exact, rational(expected)), 0);
      assert.equal(compareExact(actual.exact, helper.exact), 0);
    }
  }
});

// [utest->req~objective-values~1]
test('context-relative native goals remain explicit rather than guessing a global declaration value', async () => {
  const { dataset, goals } = await solve('Container\n  n -> int = 3\n  << max n >>\n', 'z3');
  assert.match(goals[0]!.expression, /this/);
  const value = objectiveValue(dataset, dataset.records[0]!, goals[0]!);
  assert.equal(value.kind, 'unavailable'); if (value.kind === 'unavailable') assert.match(value.reason, /not yet available/);
});

// [utest->req~objective-values~1]
test('leading-zero decimal literals extract cleanly, empty bv sum matches Z3 zero, and absent scalar double stays unavailable', async () => {
  const { dataset, goals } = await solve('b -> bv8 ?\n[ no b ]\nexpected -> bv8 = sum b\n<< max 00.5 >>\n<< max sum b >>\n', 'z3');
  assert.equal(goals.length, 2);
  const literal = objectiveValue(dataset, dataset.records[0]!, goals[0]!);
  assert.equal(literal.kind, 'number', literal.kind === 'unavailable' ? literal.reason : '');
  if (literal.kind === 'number') assert.equal(compareExact(literal.exact, decimal('0.5')), 0);
  const emptyBvSum = objectiveValue(dataset, dataset.records[0]!, goals[1]!);
  assert.equal(emptyBvSum.kind, 'number');
  if (emptyBvSum.kind === 'number') assert.equal(emptyBvSum.text, '0');

  const loaded = await native.loadModel({ documentId: 'draft', revision: 1, entry: 'Model.cfr', files: { 'Model.cfr': 'd -> double ?\nr -> real = 1\n<< max (d + r) >>\n' } });
  assert.equal(loaded.status, 'loaded', loaded.message ?? '');
  const assoc = { identity: loaded.identity, closureDigest: loaded.closure!.digest };
  const dblData = new ResultDataset(assoc, loaded.declarations!);
  const rDecl = dblData.schema.declarations.find(d => d.path.at(-1) === 'r')!;
  dblData.append(assoc, [{ kind: 'instance', json: JSON.stringify({ elements: [{ ident: 'r', uid: `${rDecl.uid}$0`, cardMin: 1, cardMax: 1, reference: 'real', value: { type: 'real', exact: '1' }, elements: [] }] }) }]);
  assert.equal(objectiveValue(dblData, dblData.records[0]!, loaded.declarations!.objectives![0]!).kind, 'unavailable');
});

// [utest->req~objective-values~1]
test('Z3 static real promotion survives empty values, branch selection and numeric set deduplication', async () => {
  const cases = [
    ['(empty + 3) / 2', '3/2'],
    ['(sum empty + 3) / 2', '3/2'],
    ['(product empty) / 2', '1/2'],
    ['(min empty + 3) / 2', '3/2'],
    ['(max empty + 3) / 2', '3/2'],
    ['(if some Absent then r else 3) / 2', '3/2'],
    ['(if no Absent then 3 else r) / 2', '3/2'],
    ['(i ++ r) / 2', '1/2'],
    ['(r ++ i) / 2', '1/2'],
    ['(i & r) / 2', '1/2'],
    ['(r & i) / 2', '1/2'],
    ['(i -- empty) / 2', '1/2'],
    ['(min (i ++ r)) / 2', '1/2'],
    ['(max (r ++ i)) / 2', '1/2'],
    ['(7 / 2 + sum empty) / 2', '3/2'],
    ['if (i ++ r) / 2 < 1 then 11 else 13', '11'],
    ['(product (empty ++ i)) / 2', '1/2'],
    ['(product (i ++ empty)) / 2', '1/2'],
  ];
  const text = [
    'Absent 0', 'empty -> real 0', 'i -> int = 1', 'r -> real = 1',
    ...cases.map(([expression], i) => `h${i} -> real = ${expression}`),
    ...cases.map(([expression]) => `<< max ${expression} >>`),
  ].join('\n') + '\n';
  const { dataset, goals } = await solve(text, 'z3'), variant = dataset.records[0]!;
  assert.equal(goals.length, cases.length);
  for (const [i, [expression, expected]] of cases.entries()) {
    const helper = variant.states[0]!.nodes.find(n => dataset.schema.declaration(n.declarationUid).path.at(-1) === `h${i}`)!.value;
    const actual = objectiveValue(dataset, variant, goals[i]!);
    assert.equal(helper.kind, 'number', expression);
    assert.equal(actual.kind, 'number', `${expression}: ${actual.kind === 'unavailable' ? actual.reason : ''}`);
    if (helper.kind === 'number' && actual.kind === 'number') {
      assert.equal(compareExact(helper.exact, expected!.includes("/") ? rational(expected!) : decimal(expected!)), 0, `native helper: ${expression}`);
      assert.equal(compareExact(actual.exact, helper.exact), 0, `${expression}: expected ${helper.text}, got ${actual.text}`);
    }
  }
});

// [utest->req~objective-values~1]
test('Z3 bitvector wrapping arithmetic and binary64-rounded double subexpressions inside real objectives match native helpers, while top-level double objectives stay unavailable', async () => {
  const bvModel = [
    'x -> bv8 = 255',
    'y -> bv8 = 1',
    'a -> bv8 = 7',
    'b -> bv8 = 2',
    'Item 2',
    '  v -> bv8',
    '[ all i : Item | i.v = 200 ]',
    'hWrapAdd -> bv8 = x + y',
    'hWrapNeg -> bv8 = -y',
    'hWrapSub -> bv8 = y - b',
    'hWrapMul -> bv8 = x * x',
    'hDiv -> bv8 = a / b',
    'hMod -> bv8 = a % b',
    'hSum -> bv8 = sum Item.v',
    '<< max (x + y) >>',
    '<< max (-y) >>',
    '<< max (y - b) >>',
    '<< max (x * x) >>',
    '<< max (a / b) >>',
    '<< max (a % b) >>',
    '<< max (sum Item.v) >>',
  ].join('\n') + '\n';
  const bv = await solve(bvModel, 'z3'), bvVariant = bv.dataset.records[0]!;
  const bvHelpers = [
    ['hWrapAdd', '0'], ['hWrapNeg', '255'], ['hWrapSub', '255'], ['hWrapMul', '1'],
    ['hDiv', '3'], ['hMod', '1'], ['hSum', '144'],
  ] as const;
  for (let i = 0; i < bvHelpers.length; i++) {
    const [name, expected] = bvHelpers[i]!;
    const helper = bvVariant.states[0]!.nodes.find(n => bv.dataset.schema.declaration(n.declarationUid).path.at(-1) === name)!.value;
    const actual = objectiveValue(bv.dataset, bvVariant, bv.goals[i]!);
    assert.equal(helper.kind, 'bitvector', name);
    assert.equal(actual.kind, 'number', `${name}: ${actual.kind === 'unavailable' ? actual.reason : ''}`);
    if (helper.kind === 'bitvector' && actual.kind === 'number') {
      assert.equal(helper.unsigned, expected, `native Z3 helper ${name}`);
      assert.equal(actual.text, helper.unsigned, `${name} must match native width-specific wrapping`);
    }
  }

  const dblInRealModel = [
    'r0 -> real',
    '[ r0 = 0 ]',
    'r2 -> real',
    '[ r2 = 2 ]',
    'dx -> double = 9007199254740992',
    'dy -> double = 1',
    'd -> double = 1.5e0',
    'hRounded -> real = r0 + (dx + dy)',
    'hMixed -> real = r2 + d',
    '<< max (r0 + (dx + dy)) >>',
    '<< max (r2 + d) >>',
  ].join('\n') + '\n';
  const rd = await solve(dblInRealModel, 'z3'), rdVariant = rd.dataset.records[0]!;
  for (const [i, name, expected] of [[0, 'hRounded', '9007199254740992'], [1, 'hMixed', '7/2']] as const) {
    const helper = rdVariant.states[0]!.nodes.find(n => rd.dataset.schema.declaration(n.declarationUid).path.at(-1) === name)!.value;
    const actual = objectiveValue(rd.dataset, rdVariant, rd.goals[i]!);
    assert.equal(helper.kind, 'number', name);
    assert.equal(actual.kind, 'number', `${name}: ${actual.kind === 'unavailable' ? actual.reason : ''}`);
    if (helper.kind === 'number' && actual.kind === 'number') {
      assert.equal(compareExact(helper.exact, expected.includes('/') ? rational(expected) : decimal(expected)), 0, `native Z3 helper ${name}`);
      assert.equal(compareExact(actual.exact, helper.exact), 0, `${name} must match native binary64 rounding before real promotion`);
    }
  }

  // Native Z3 rejects top-level double objectives; saved-data analysis must keep them explicitly unavailable too.
  const dblLoaded = await native.loadModel({ documentId: 'draft', revision: 1, entry: 'Model.cfr', files: { 'Model.cfr': 'x -> double = 9007199254740992\ny -> double = 1\n<< max (x + y) >>\n' } });
  assert.equal(dblLoaded.status, 'loaded', dblLoaded.message ?? '');
  const assoc = { identity: dblLoaded.identity, closureDigest: dblLoaded.closure!.digest };
  const dblData = new ResultDataset(assoc, dblLoaded.declarations!);
  const xDecl = dblData.schema.declarations.find(d => d.path.at(-1) === 'x')!;
  const yDecl = dblData.schema.declarations.find(d => d.path.at(-1) === 'y')!;
  dblData.append(assoc, [{ kind: 'instance', json: JSON.stringify({ elements: [
    { ident: 'x', uid: `${xDecl.uid}$0`, cardMin: 1, cardMax: 1, reference: 'double', value: 9007199254740992, elements: [] },
    { ident: 'y', uid: `${yDecl.uid}$0`, cardMin: 1, cardMax: 1, reference: 'double', value: 1, elements: [] },
  ] }) }]);
  const topDbl = objectiveValue(dblData, dblData.records[0]!, dblLoaded.declarations!.objectives![0]!);
  assert.equal(topDbl.kind, 'unavailable');
  if (topDbl.kind === 'unavailable') assert.match(topDbl.reason, /Double objectives are not supported/i);
});
