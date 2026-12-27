import { test } from "node:test";
import assert from "node:assert/strict";
import { ClaferToolchain, installationFromRoot } from "../server/toolchain.ts";
import { ResultDataset } from "../src/results/store.ts";
import { objectiveValue } from "../src/results/objectives.ts";
import { compareExact, decimal, rational } from "../src/results/exact.ts";
const native = new ClaferToolchain(installationFromRoot(process.env.CLAFER_TOOLCHAIN_ROOT!));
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
  const { dataset, goals } = await solve('whole -> int = 9007199254740993\nx ->> decimal 2\n[ x = 0.1 ]\nratio -> real\n[ ratio * 3 = 1 ]\nempty -> int 0\n<< max whole >>\n<< min sum x >>\n<< max ratio >>\n<< min empty >>\n<< max whole * 1 >>\n', 'z3');
  for (const [i, expected] of ['9007199254740993', '1/5', '1/3', '0'].entries()) {
    const value = objectiveValue(dataset, dataset.records[0]!, goals[i]!); assert.equal(value.kind, 'number', value.kind === 'unavailable' ? value.reason : '');
    if (value.kind === 'number') assert.equal(compareExact(value.exact, expected.includes('/') ? rational(expected) : decimal(expected)), 0);
  }
  const unsupported = objectiveValue(dataset, dataset.records[0]!, goals[4]!); assert.equal(unsupported.kind, 'unavailable'); if (unsupported.kind === 'unavailable') assert.match(unsupported.reason, /not yet available/);
  const other = new ResultDataset(dataset.association, { declarations: dataset.schema.declarations, error: null }); // Must not bind a foreign record to a same-shaped schema.
  assert.equal(objectiveValue(other, dataset.records[0]!, goals[0]!).kind, 'unavailable');
});

// [utest->req~objective-values~1]
test('context-relative native goals remain explicit rather than guessing a global declaration value', async () => {
  const { dataset, goals } = await solve('Container\n  n -> int = 3\n  << max n >>\n', 'z3');
  assert.match(goals[0]!.expression, /this/);
  const value = objectiveValue(dataset, dataset.records[0]!, goals[0]!);
  assert.equal(value.kind, 'unavailable'); if (value.kind === 'unavailable') assert.match(value.reason, /not yet available/);
});

// [utest->req~objective-values~1]
test('leading-zero decimal literals extract cleanly and absent optional unsupported reference types stay unavailable', async () => {
  const { dataset, goals } = await solve('b -> bv8 ?\n[ no b ]\n<< max 00.5 >>\n<< max sum b >>\n', 'z3');
  assert.equal(goals.length, 2);
  const literal = objectiveValue(dataset, dataset.records[0]!, goals[0]!);
  assert.equal(literal.kind, 'number', literal.kind === 'unavailable' ? literal.reason : '');
  if (literal.kind === 'number') assert.equal(compareExact(literal.exact, decimal('0.5')), 0);
  assert.equal(objectiveValue(dataset, dataset.records[0]!, goals[1]!).kind, 'unavailable');

  const loaded = await native.loadModel({ documentId: 'draft', revision: 1, entry: 'Model.cfr', files: { 'Model.cfr': 'd -> double ?\nr -> real = 1\n<< max (d + r) >>\n' } });
  assert.equal(loaded.status, 'loaded', loaded.message ?? '');
  const assoc = { identity: loaded.identity, closureDigest: loaded.closure!.digest };
  const dblData = new ResultDataset(assoc, loaded.declarations!);
  const rDecl = dblData.schema.declarations.find(d => d.path.at(-1) === 'r')!;
  dblData.append(assoc, [{ kind: 'instance', json: JSON.stringify({ elements: [{ ident: 'r', uid: `${rDecl.uid}$0`, cardMin: 1, cardMax: 1, reference: 'real', value: { type: 'real', exact: '1' }, elements: [] }] }) }]);
  assert.equal(objectiveValue(dblData, dblData.records[0]!, loaded.declarations!.objectives![0]!).kind, 'unavailable');
});
