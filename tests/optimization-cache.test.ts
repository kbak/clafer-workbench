import { test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { OptimizationCache, optimizationCacheKey } from "../server/optimization-cache.ts";
import type { CacheInput, CachedFront } from "../server/optimization-cache.ts";
import { SolverSessions } from "../server/sessions.ts";
import { optimizationSummary } from "../src/shell/optimization-view.ts";
import type { RunView } from "../src/workspace/workspace.ts";
import { TOOLCHAIN } from "../src/toolchain/contract.ts";
const input: CacheInput = {
  source: { documentId: 'draft', revision: 1, entry: 'model.cfr', files: { 'model.cfr': 'n -> int\n', 'part.cfr': 'Part ?\n' } },
  closure: { inputDigest: 'source', digest: 'complete', entry: 'model.cfr', files: [{ id: 'model.cfr', path: 'model.cfr', text: 'n -> int\n' }] },
  settings: { tool: 'optimize', backend: 'z3', scope: 1, limit: 1 },
  declarations: { error: null, temporal: false, objectives: [], declarations: [{ uid: 'n', path: ['n'], abstract: false, shape: { parent: null, super: null, cardinality: { min: 1, max: 1 }, groupCardinality: { min: 0, max: -1, keyword: false }, reference: { primitive: 'int', targets: [], set: false }, wireReference: 'int' } }] }
};
// Synthetic completed solver result; only the native-session owner can admit real cache entries.
const front: CachedFront = { identity: { documentId: 'draft', revision: 1, runId: 'original', sourceDigest: 'source', toolchainRevision: TOOLCHAIN.revision },
  completedAt: 1, backend: 'z3', bounds: { defaultScope: 1, named: { n: 1 }, integers: null }, declarations: input.declarations, outcome: 'exhausted',
  records: [{ kind: 'instance', json: '{"elements":[{"ident":"n","uid":"n$0","cardMin":1,"cardMax":1,"reference":"int","value":9007199254740993,"elements":[]}]}' }], output: [{ sequence: 0, stream: 'stdout', text: 'original output\n' }] };
// [utest->req~optimization-cache~1]
test('cache identity includes complete source, imports, solver policy/limits and native metadata, independently of UI document IDs', () => {
  const key = optimizationCacheKey(input);
  assert.equal(optimizationCacheKey({ ...input, source: { ...input.source, documentId: 'reference', revision: 99, files: { 'part.cfr': 'Part ?\n', 'model.cfr': 'n -> int\n' } } }), key);
  assert.equal(optimizationCacheKey({ ...input, settings: { ...input.settings, maxInt: undefined, solverTimeoutMs: undefined } as unknown as CacheInput['settings'] }), key);
  const alternatives: CacheInput[] = [
    { ...input, source: { ...input.source, importBase: 'https://example.org/model.cfr' } },
    { ...input, source: { ...input.source, entry: 'part.cfr' } },
    { ...input, source: { ...input.source, files: { ...input.source.files, 'part.cfr': 'Changed ?\n' } } },
    { ...input, closure: { ...input.closure, files: [...input.closure.files, { id: 'remote.cfr', path: 'remote.cfr', text: 'Remote ?\n' }] } },
    { ...input, declarations: { ...input.declarations, objectives: [{ index: 0, direction: 'min', source: '<< min n >>', expression: 'n', file: 'model.cfr', line: 2 }] } },
    ...[{ backend: 'choco' as const }, { backend: 'auto' as const }, { scope: 2 }, { maxInt: 12 }, { minInt: -3 }, { limit: 2 }, { solverTimeoutMs: 4 }, { encodingTimeoutMs: 5 }, { scopeStrategy: 'none' as const }].map(settings => ({ ...input, settings: { ...input.settings, ...settings } }))
  ];
  for (const changed of alternatives) assert.notEqual(optimizationCacheKey(changed), key);
});
// [utest->req~optimization-cache~1]
test('cache retains exact records/provenance, isolates owners and prevents caller mutation or partial/invalid admission', () => {
  const cache = new OptimizationCache(); assert.equal(cache.get('owner', input), null);
  assert.equal(cache.put('owner', input, front), 'stored'); assert.deepEqual(cache.get('owner', input), front); assert.equal(cache.get('another-owner', input), null);
  const received = cache.get('owner', input)!; (received.records[0] as any).json = 'changed'; assert.equal(cache.get('owner', input)!.records[0]!.json, front.records[0]!.json);
  for (const bad of [{ ...front, outcome: 'instances' }, { ...front, identity: { ...front.identity, toolchainRevision: 'older' } }, { ...front, outcome: 'infeasible-within-bounds' }, { ...front, records: [{ kind: 'instance', json: '{"elements":[{"uid":"missing$0"}]}' }] }]) assert.throws(() => cache.put('owner', input, bad as CachedFront));
  assert.deepEqual(cache.get('owner', input), front); cache.clear(); assert.equal(cache.get('owner', input), null);
});
// [utest->req~optimization-cache~1]
test('cache expiration, LRU eviction and explicit byte rejection never substitute stale data', () => {
  let now = 0; const cache = new OptimizationCache({ maxEntries: 2, ttlMs: 10, now: () => now });
  cache.put('first', input, front); cache.put('second', input, front); cache.get('first', input); cache.put('third', input, front);
  assert.equal(cache.get('second', input), null); assert.ok(cache.get('first', input)); now = 10; assert.equal(cache.get('first', input), null);
  const small = new OptimizationCache({ maxBytes: 1 }); assert.equal(small.put('owner', input, front), 'too-large'); assert.equal(small.get('owner', input), null);
});

// [utest->req~optimization-cache~1]
test('paged cached delivery is labelled as receiving until every retained record has arrived', () => {
  const run = { session: { records: [front.records[0]], message: null, snapshot: { state: 'closed', generation: { outcome: 'exhausted', records: 2, declarations: front.declarations, cache: { status: 'hit' } }, message: null, exit: null } } } as unknown as RunView;
  assert.match(optimizationSummary(run), /Cached result · Receiving retained results/); assert.doesNotMatch(optimizationSummary(run), /Complete/);
});

// [utest->req~optimization-cache~1]
test('quitting during cache lookup cancels cleanly without starting a solver on a cache miss', async t => {
  let opened = 0, aborted = false, release!: () => void, entered!: () => void;
  const gate = new Promise<void>(r => { release = r; }), preparing = new Promise<void>(r => { entered = r; }); t.after(() => release());
  const sessions = new SolverSessions({ client: {
    async loadModel(_source, options) {
      entered();
      options?.signal?.addEventListener('abort', () => { aborted = true; });
      await gate;
      return { identity: { ...front.identity, runId: crypto.randomUUID() }, closure: input.closure, imports: { end: 'exited', code: 0, signal: null, stdout: '', stderr: '' }, declarations: input.declarations, status: 'loaded', message: null };
    },
    async openSession() { opened++; throw new Error('openSession should not run after quit during cache lookup'); }
  } }); t.after(() => sessions.close());
  const id = crypto.randomUUID();
  sessions.start('owner', { sessionId: id, requestId: crypto.randomUUID(), source: input.source, settings: input.settings, useCache: true });
  await preparing;
  sessions.action('owner', id, crypto.randomUUID(), { kind: 'quit' });
  release();
  const until = Date.now() + 5000;
  while (sessions.poll('owner', id, 0).snapshot.state !== 'closed' && Date.now() < until) await delay(5);
  const final = sessions.poll('owner', id, 0).snapshot;
  assert.equal(final.state, 'closed');
  assert.equal(aborted, true);
  assert.equal(opened, 0);
  assert.equal(final.generation.cache?.status, 'unavailable');
});

// [utest->req~optimization-cache~1]
test('cache replay hitting output-limit records both outcome and interruption metadata', async t => {
  const sessions = new SolverSessions({ historyBytes: 1500, client: {
    async loadModel() {
      return { identity: { ...front.identity, runId: crypto.randomUUID() }, closure: input.closure, imports: { end: 'exited', code: 0, signal: null, stdout: '', stderr: '' }, declarations: input.declarations, status: 'loaded', message: null };
    },
    async openSession() { throw new Error('openSession should not run on cache hit'); }
  } }); t.after(() => sessions.close());
  const cache = (sessions as unknown as { cache: OptimizationCache }).cache;
  cache.put('owner', input, { ...front, output: [{ sequence: 0, stream: 'stdout', text: 'x'.repeat(2000) }] });
  const id = crypto.randomUUID();
  sessions.start('owner', { sessionId: id, requestId: crypto.randomUUID(), source: input.source, settings: input.settings, useCache: true });
  const until = Date.now() + 5000;
  while (sessions.poll('owner', id, 0).snapshot.state !== 'closed' && Date.now() < until) await delay(5);
  const final = sessions.poll('owner', id, 0).snapshot;
  assert.equal(final.state, 'closed');
  assert.equal(final.generation.outcome, 'output-limit');
  assert.deepEqual(final.generation.interruption, { kind: 'output-limit', stage: 'search' });
});
