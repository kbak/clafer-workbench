import { test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { ClaferToolchain, installationFromRoot } from "../server/toolchain.ts";
import { SolverSessions } from "../server/sessions.ts";
import type { SessionAction, SessionEvent } from "../src/sessions/contract.ts";
import type { SessionToolchain } from "../server/sessions.ts";
import { ResultDataset } from "../src/results/store.ts";
const root = process.env.CLAFER_TOOLCHAIN_ROOT;
if (!root) throw new Error("Optimization checks require the pinned native toolchain");
const native = new ClaferToolchain(installationFromRoot(root));
const model = 'x -> int\ny -> int\n[ x >= 0 && x <= 2 && y = x ]\nextra ?\n<< max x >>\n<< min y >>\n';
const source = (text = model) => ({ documentId: 'optimization', revision: 0, entry: 'model.cfr', files: { 'model.cfr': text } });
async function until(check: () => boolean, detail: () => unknown) { const end = Date.now() + 30_000; while (Date.now() < end) { if (check()) return; await delay(10); } assert.fail(JSON.stringify(detail())); }
function run(t: { after: (callback: () => Promise<void>) => void }, backend: 'choco' | 'z3' | 'auto', text = model, client: SessionToolchain = native) {
  const sessions = new SolverSessions({ client }); t.after(() => sessions.close());
  const input = { sessionId: crypto.randomUUID(), requestId: crypto.randomUUID(), source: source(text), settings: { tool: 'optimize' as const, backend, scope: 1, limit: 1 } };
  sessions.start('owner', input);
  const snapshot = () => sessions.poll('owner', input.sessionId, 0).snapshot;
  const events = () => { const all: SessionEvent[] = []; let cursor = 0; do { const page = sessions.poll('owner', input.sessionId, cursor); all.push(...page.events); cursor = page.cursor; if (!page.more) return all; } while (true); };
  const settled = async () => { await until(() => ['closed', 'ready'].includes(snapshot().state), snapshot); return snapshot(); };
  const action = (action: SessionAction, requestId = crypto.randomUUID()) => sessions.action('owner', input.sessionId, requestId, action);
  return { sessions, input, snapshot, events, settled, action };
}
function dataset(r: ReturnType<typeof run>) {
  const s = r.snapshot(), closure = r.events().find(e => e.kind === 'imports')!; assert.equal(closure.kind, 'imports');
  const association = { identity: s.generation.identity!, closureDigest: closure.closure.digest };
  const data = new ResultDataset(association, s.generation.declarations!);
  data.append(association, r.events().flatMap(e => e.kind === 'solutions' ? e.records : [])); return data;
}
for (const backend of ['choco', 'z3', 'auto'] as const) {
  // [utest->req~optimization-session~1]
  test(`${backend}: full front ignores finite batch size, preserves tied configurations and actual objective order/direction`, async t => {
    const r = run(t, backend), result = await r.settled();
    assert.equal(result.state, 'closed'); assert.equal(result.exit?.code, 0);
    assert.equal(result.generation.outcome, 'exhausted'); assert.equal(result.request.batch, undefined);
    assert.equal(result.generation.records, 6, 'three trade-off vectors, each with two optional-feature choices');
    const objectives = result.generation.declarations!.objectives!;
    assert.deepEqual(objectives.map(o => [o.index, o.direction, o.line]), [[0, 'max', 5], [1, 'min', 6]]);
    assert.match(objectives[0]!.source, /max x/); assert.match(objectives[1]!.source, /min y/);
    const data = dataset(r), observations = data.records.map(v => {
      const nodes = v.states[0]!.nodes;
      const x = nodes.find(n => data.schema.declaration(n.declarationUid).path[0] === 'x')!;
      assert.equal(x.value.kind, 'number');
      return `${x.value.kind === 'number' ? x.value.text : ''}:${nodes.some(n => data.schema.declaration(n.declarationUid).path[0] === 'extra')}`;
    }).sort();
    assert.deepEqual(observations, ['0:false', '0:true', '1:false', '1:true', '2:false', '2:true']);
    assert.equal(r.sessions.start('owner', r.input).generation.records, 6, 'lost start acknowledgement cannot rerun the front');
  });
}
// [utest->req~optimization-session~1]
test('Stop retains the in-flight certified point; Continue resumes the same fixed-bounds search and cannot replay twice', async t => {
  let release!: () => void, searching = false; const gate = new Promise<void>(r => { release = r; }); t.after(async () => release());
  const client: SessionToolchain = { async openSession(...args) {
    const opened = await native.openSession(...args);
    if (opened.session) { const command = opened.session.command.bind(opened.session); let held = false;
      opened.session.command = async text => { if (text === 'n' && !held) { held = true; searching = true; await gate; } return command(text); };
    } return opened;
  } };
  const r = run(t, 'choco', model, client); await until(() => searching, r.snapshot);
  r.action({ kind: 'stop' }); release(); const stopped = await r.settled();
  assert.equal(stopped.state, 'ready'); assert.equal(stopped.request.status, 'stopped'); assert.equal(stopped.generation.records, 2);
  assert.equal(stopped.generation.outcome, 'instances');
  assert.throws(() => r.action({ kind: 'default-scope', value: 2 }), /new optimization/);
  assert.throws(() => r.action({ kind: 'next', count: 1 }), /Continue/);
  const requestId = crypto.randomUUID(); r.action({ kind: 'optimize' }, requestId); r.action({ kind: 'optimize' }, requestId);
  const complete = await r.settled(); assert.equal(complete.generation.records, 6); assert.equal(complete.generation.outcome, 'exhausted');
  assert.equal(r.action({ kind: 'optimize' }, requestId).generation.records, 6);
});

// [utest->req~optimization-session~1]
test('Stop during startup still reads effective bounds before pausing and retains them through Continue', async t => {
  let release!: () => void, opening = false; const gate = new Promise<void>(r => { release = r; }); t.after(async () => release());
  const client: SessionToolchain = { async openSession(...args) { opening = true; await gate; return native.openSession(...args); } };
  const r = run(t, 'choco', model, client); await until(() => opening, r.snapshot);
  r.action({ kind: 'stop' }); release(); const stopped = await r.settled();
  assert.equal(stopped.state, 'ready'); assert.equal(stopped.generation.records, 1);
  assert.ok(stopped.generation.bounds, 'effective bounds must be read even when Stop arrived during startup');
  r.action({ kind: 'optimize' }); const complete = await r.settled();
  assert.equal(complete.generation.records, 6); assert.equal(complete.generation.outcome, 'exhausted');
  assert.ok(complete.generation.bounds);
});
// [utest->req~optimization-session~1]
test('temporal syntax and static Alloy reductions are rejected; no-objective and infeasible static models retain their actual classification', async t => {
  for (const text of ['initial A\nfinal B ?\n<< min #B >>\n', 'final A\n<< max #A >>\n']) {
    const r = run(t, 'auto', text), result = await r.settled();
    assert.equal(result.state, 'closed'); assert.equal(result.generation.records, 0); assert.match(result.message!, /static models only/);
    assert.equal(result.generation.outcome, null);
  }
  const feasible = run(t, 'choco', 'Feature ?\n'), all = await feasible.settled();
  assert.equal(all.generation.records, 2); assert.deepEqual(all.generation.declarations!.objectives, []);
  const empty = run(t, 'choco', 'Feature\n[ no Feature ]\n<< max #Feature >>\n'), absent = await empty.settled();
  assert.equal(absent.generation.records, 0); assert.equal(absent.generation.outcome, 'infeasible-within-bounds');
});

// [utest->req~optimization-session~1]
test('native catalogue preserves one through five objectives, imported/nested goals and long multiline source', async t => {
  for (let count = 1; count <= 5; count++) {
    const goals = Array.from({ length: count }, (_, i) => `<< ${i % 2 ? 'min' : 'max'} n >>`);
    const r = run(t, 'choco', `n -> int = 1\n${goals.join('\n')}\n`), s = await r.settled();
    assert.equal(s.generation.outcome, 'exhausted');
    assert.deepEqual(s.generation.declarations!.objectives!.map(o => [o.direction, o.line]), goals.map((_, i) => [i % 2 ? 'min' : 'max', i + 2]));
  }
  const name = 'longObjectiveAttribute'.repeat(12);
  const imported = `Container\n  ${name} -> int = 1\n  << max ${name} >>\n`;
  const text = `//# OPTIONS --import goals.cfr\nRoot {\n  << min (Container.${name}\n    + 0) >>\n}\n`;
  const opened = await native.openSession({ ...source(text), files: { 'model.cfr': text, 'goals.cfr': imported } }, { backend: 'choco', tool: 'optimize', scope: 1, limit: 1 });
  assert.ok(opened.session); t.after(async () => { await opened.session!.terminate(); }); await opened.session.started;
  assert.equal(opened.session.declarations.error, null);
  const goals = opened.session.declarations.objectives!;
  assert.equal(goals.length, 2); assert.deepEqual(goals.map(o => o.direction), ['max', 'min'], 'imports precede the entry model in native objective order');
  const nested = goals.find(o => o.direction === 'max')!, multiline = goals.find(o => o.direction === 'min')!;
  assert.match(nested.file, /goals\.cfr$/); assert.equal(nested.line, 3); assert.ok(nested.source.includes(name));
  assert.match(multiline.file, /model\.cfr$/); assert.equal(multiline.line, 3); assert.ok(multiline.source.includes('\n')); assert.ok(multiline.source.includes(name));
  assert.ok(goals.every(o => o.expression.includes(name)));
});
