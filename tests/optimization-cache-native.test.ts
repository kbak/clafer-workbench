import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import type { CapturedSource, SourceClosure } from "../src/toolchain/contract.ts";
import { createServer } from "node:http";
import { test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { ClaferToolchain, installationFromRoot } from "../server/toolchain.ts";
import { SolverSessions } from "../server/sessions.ts";
import type { SessionStart } from "../server/sessions.ts";
import type { SessionEvent } from "../src/sessions/contract.ts";
const root = process.env.CLAFER_TOOLCHAIN_ROOT;
if (!root) throw new Error('Cache checks require the pinned native toolchain');
const installation = installationFromRoot(root), native = new ClaferToolchain(installation);
const source = { documentId: 'draft', revision: 0, entry: 'model.cfr', files: { 'model.cfr': 'n -> int = 9007199254740993\nextra ?\n<< max n >>\n' } };
function collect(sessions: SolverSessions, owner: string, id: string) { let cursor = 0; const events: SessionEvent[] = []; while (true) { const page = sessions.poll(owner, id, cursor); events.push(...page.events); cursor = page.cursor; if (!page.more) return { snapshot: page.snapshot, events }; } }
// [utest->req~optimization-cache~1]
test('native complete-front caching reuses exact points with original provenance and new target identity, while misses and bypass really solve', async t => {
  let starts = 0; const sessions = new SolverSessions({ client: { loadModel: native.loadModel.bind(native), async openSession(...args) { starts++; return native.openSession(...args); } } }); t.after(() => sessions.close());
  const base: Omit<SessionStart, 'sessionId' | 'requestId'> = { source, settings: { tool: 'optimize', backend: 'z3', scope: 1, limit: 1 }, useCache: true };
  async function run(change: Partial<typeof base> = {}, owner = 'owner') {
    const input = { ...base, ...change, sessionId: crypto.randomUUID(), requestId: crypto.randomUUID() }; sessions.start(owner, input);
    const until = Date.now() + 30000; while (sessions.poll(owner, input.sessionId, 0).snapshot.state !== 'closed' && Date.now() < until) await delay(10);
    const result = collect(sessions, owner, input.sessionId); assert.equal(result.snapshot.state, 'closed'); return { input, ...result };
  }
  const fresh = await run(); assert.equal(starts, 1); assert.equal(fresh.snapshot.generation.cache?.stored, true); assert.equal(fresh.snapshot.generation.records, 2);
  const cached = await run({ source: { ...source, documentId: 'reference', revision: 7 } });
  assert.equal(starts, 1); assert.equal(cached.snapshot.generation.cache?.status, 'hit'); assert.equal(cached.snapshot.generation.outcome, 'exhausted');
  assert.deepEqual(cached.snapshot.generation.cache!.origin!.identity, fresh.snapshot.generation.identity);
  assert.equal(cached.snapshot.generation.identity!.documentId, 'reference'); assert.equal(cached.snapshot.generation.identity!.revision, 7);
  const records = (events: SessionEvent[]) => events.flatMap(e => e.kind === 'solutions' ? e.records : []);
  assert.deepEqual(records(cached.events), records(fresh.events)); assert.match(records(cached.events)[0]!.json, /9007199254740993/);
  assert.deepEqual(sessions.start('owner', cached.input), cached.snapshot, 'retry cannot allocate or replay again');
  assert.throws(() => sessions.action('owner', cached.input.sessionId, crypto.randomUUID(), { kind: 'optimize' }), /closed/);
  assert.match(cached.events.filter(e => e.kind === 'output').map(e => e.output.text).join(''), /No solver was started/);
  await run({ useCache: false }); assert.equal(starts, 2);
  await run({ settings: { ...base.settings, scope: 2 } }); assert.equal(starts, 3);
  await run({ source: { ...source, files: { 'model.cfr': source.files['model.cfr'] + 'changed ?\n' } } }); assert.equal(starts, 4);
  await run({}, 'another-owner'); assert.equal(starts, 5);
});
// [utest->req~optimization-cache~1]
test('native imported contents and bounded infeasibility are part of cached-result meaning; an interrupted front cannot populate it', async t => {
  let starts = 0; const sessions = new SolverSessions({ client: { loadModel: native.loadModel.bind(native), async openSession(...args) { starts++; return native.openSession(...args); } } }); t.after(() => sessions.close());
  async function run(text: string, settings = { tool: 'optimize' as const, backend: 'z3' as const, scope: 1, limit: 1 }, part = 'Part ?\n') {
    const input = { sessionId: crypto.randomUUID(), requestId: crypto.randomUUID(), source: { ...source, files: { 'model.cfr': text, 'part.cfr': part } }, settings, useCache: true };
    sessions.start('owner', input); const until = Date.now() + 30000; while (sessions.poll('owner', input.sessionId, 0).snapshot.state !== 'closed' && Date.now() < until) await delay(10);
    return collect(sessions, 'owner', input.sessionId);
  }
  const text = '//# OPTIONS --import part.cfr\nn -> int = 1\n<< max n >>\n';
  const first = await run(text); assert.equal(first.snapshot.generation.records, 2);
  assert.equal((await run(text)).snapshot.generation.cache?.status, 'hit'); assert.equal(starts, 1);
  assert.equal((await run(text, undefined, 'Part\n')).snapshot.generation.records, 1); assert.equal(starts, 2);
  const infeasible = await run('Feature\n[ no Feature ]\n<< max #Feature >>\n'); assert.equal(infeasible.snapshot.generation.outcome, 'infeasible-within-bounds');
  const again = await run('Feature\n[ no Feature ]\n<< max #Feature >>\n'); assert.equal(again.snapshot.generation.cache?.status, 'hit'); assert.equal(again.snapshot.generation.records, 0);
  const heavy = 'Root\n' + Array.from({ length: 120 }, (_, i) => `  f${i} ?`).join('\n') + '\n<< max #Root.f0 >>\n';
  const settings = { tool: 'optimize' as const, backend: 'z3' as const, scope: 1, limit: 1, encodingTimeoutMs: 1 };
  const interrupted = await run(heavy, settings); assert.equal(interrupted.snapshot.generation.outcome, 'inconclusive'); assert.notEqual(interrupted.snapshot.generation.cache?.stored, true);
  const before = starts; assert.equal((await run(heavy, settings)).snapshot.generation.cache?.status, 'miss'); assert.equal(starts, before + 1);
});

// [utest->req~optimization-cache~1]
test('changing remote import contents invalidates cache even when the editable source is identical; explicit captures remain frozen', async t => {
  let value = 1, requests = 0, starts = 0;
  const remote = createServer((_req, res) => { requests++; res.end(`abstract Base\n  value -> int = ${value}\n`); });
  await new Promise<void>(resolve => remote.listen(0, '127.0.0.1', resolve)); t.after(() => new Promise<void>(resolve => remote.close(() => resolve())));
  const address = remote.address(); assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}/model.cfr`;
  const model = { ...source, importBase: base, files: { 'model.cfr': '//# OPTIONS --import="types.cfr"\nRoot : Base\n<< max Root.value >>\n' } };
  const rejected = await native.loadModel(model); assert.equal(rejected.status, 'failed'); assert.equal(requests, 0);
  // Only the existing test harness permits loopback imports; product network policy remains intact.
  const harness = await mkdtemp(path.join(tmpdir(), 'clafer-cache-imports-')); t.after(() => rm(harness, { recursive: true, force: true }));
  const execute = promisify(execFile), classes = `${path.resolve('dist/native')}${path.delimiter}${installation.compilerJar}`;
  await execute('java', ['-m', 'jdk.compiler/com.sun.tools.javac.Main', '--release', '21', '-cp', classes, '-d', harness, 'tests/native/CaptureFixture.java']);
  await writeFile(path.join(harness, 'model.cfr'), model.files['model.cfr']);
  async function capture(): Promise<SourceClosure> {
    const manifest = path.join(harness, 'manifest.json');
    await execute('java', ['-cp', `${harness}${path.delimiter}${classes}`, 'org.clafer.frontend.CaptureFixture', path.join(harness, 'model.cfr'), harness, path.join(harness, 'staged'), manifest, base]);
    const parsed = JSON.parse(await readFile(manifest, 'utf8')) as { entry: string; files: CapturedSource[] };
    return { ...parsed, inputDigest: rejected.identity.sourceDigest, digest: createHash('sha256').update(JSON.stringify({ entry: parsed.entry, files: parsed.files })).digest('hex') };
  }
  const sessions = new SolverSessions({ client: { async loadModel(source, options = {}) { return native.loadModel(source, { ...options, imports: options.imports ?? await capture() }); }, async openSession(...args) { starts++; return native.openSession(...args); } } }); t.after(() => sessions.close());
  async function run(imports?: SessionStart['imports']) {
    const input = { sessionId: crypto.randomUUID(), requestId: crypto.randomUUID(), source: model, settings: { tool: 'optimize' as const, backend: 'choco' as const, scope: 1, limit: 1 }, useCache: true, ...(imports ? { imports } : {}) };
    sessions.start('owner', input); const until = Date.now() + 30000; while (sessions.poll('owner', input.sessionId, 0).snapshot.state !== 'closed' && Date.now() < until) await delay(10);
    const result = collect(sessions, 'owner', input.sessionId); assert.equal(result.snapshot.generation.outcome, 'exhausted'); return result;
  }
  const original = await run(), closureEvent = original.events.find(e => e.kind === 'imports')!; assert.equal(closureEvent.kind, 'imports');
  assert.equal((await run()).snapshot.generation.cache?.status, 'hit'); assert.equal(starts, 1); assert.equal(requests, 2);
  value = 7; const changed = await run(); assert.equal(changed.snapshot.generation.cache?.status, 'miss'); assert.equal(starts, 2); assert.equal(requests, 3);
  assert.equal(changed.snapshot.generation.identity!.sourceDigest, original.snapshot.generation.identity!.sourceDigest);
  assert.match(changed.events.flatMap(e => e.kind === 'solutions' ? e.records.map(r => r.json) : []).join(''), /"value"\s*:\s*7/);
  const captured = await run(closureEvent.closure); assert.equal(captured.snapshot.generation.cache?.status, 'hit'); assert.equal(starts, 2); assert.equal(requests, 3);
  assert.match(captured.events.flatMap(e => e.kind === 'solutions' ? e.records.map(r => r.json) : []).join(''), /"value"\s*:\s*1/);
});

// [utest->req~optimization-cache~1]
test('cancelling cache preparation never starts a solver or replaces an existing verified entry', async t => {
  let starts = 0, hold = false, release!: () => void, entered!: () => void;
  const gate = new Promise<void>(r => { release = r; }), preparing = new Promise<void>(r => { entered = r; }); t.after(() => release());
  const sessions = new SolverSessions({ client: {
    async loadModel(...args) { if (hold) { entered(); await gate; } return native.loadModel(...args); },
    async openSession(...args) { starts++; return native.openSession(...args); }
  } }); t.after(() => sessions.close());
  function start() { const input = { sessionId: crypto.randomUUID(), requestId: crypto.randomUUID(), source, settings: { tool: 'optimize' as const, backend: 'z3' as const, scope: 1, limit: 1 }, useCache: true }; sessions.start('owner', input); return input; }
  async function closed(id: string) { const until = Date.now() + 30000; while (sessions.poll('owner', id, 0).snapshot.state !== 'closed' && Date.now() < until) await delay(10); return collect(sessions, 'owner', id).snapshot; }
  assert.equal((await closed(start().sessionId)).generation.cache?.stored, true); assert.equal(starts, 1);
  hold = true; const cancelled = start(); await preparing; sessions.action('owner', cancelled.sessionId, crypto.randomUUID(), { kind: 'kill' }); release();
  const result = await closed(cancelled.sessionId); assert.equal(result.generation.cache?.status, 'unavailable'); assert.equal(result.generation.records, 0); assert.equal(starts, 1);
  hold = false; assert.equal((await closed(start().sessionId)).generation.cache?.status, 'hit'); assert.equal(starts, 1);
});
