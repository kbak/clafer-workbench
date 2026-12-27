import { test } from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { SolverSessions } from "../server/sessions.ts";
import type { SessionToolchain } from "../server/sessions.ts";
import { NativeSession } from "../server/native-session.ts";
import { optimizationSummary } from "../src/shell/optimization-view.ts";
import type { RunView } from "../src/workspace/workspace.ts";
import { TOOLCHAIN } from "../src/toolchain/contract.ts";

// A transport fault fixture. Actual front membership has an independent native oracle.
function fixture(mode: string) {
  const commands: string[] = [];
  const client: SessionToolchain = { async openSession(source, settings, options = {}) {
    const identity = { runId: crypto.randomUUID(), documentId: source.documentId, revision: source.revision, sourceDigest: 'fixture', toolchainRevision: TOOLCHAIN.revision };
    const closure = { inputDigest: 'fixture', digest: 'fixture', entry: source.entry, files: [] };
    const script = String.raw`
const mode = process.argv[1];
const frame = x => process.stdout.write(JSON.stringify(x)+'\n');
const out = (data, stream='stdout') => frame({type:'output', stream, data:Buffer.from(data).toString('base64')});
let boundary=0, count=0;
const ready = () => { out('\nChoco> '); frame({type:'ready', boundary:boundary++}); };
out('Preparing model\n');
if(mode!=='startup') { out('{"elements":[]}\n'); ready(); }
require('node:readline').createInterface({input:process.stdin}).on('line', line => {
 out('command: '+line+'\n');
 if(line==='q' && mode==='shutdown') return;
 if(line==='scope' && mode==='bounds-timeout') return;
 if(line==='q') { frame({type:'returned'}); process.exit(0); }
 if(line==='scope') out('Global scope = 1\n');
 if(line==='O') out(" 'm'axInt   127\n");
 if(line==='n') {
   count++;
   if(count>1 || mode==='shutdown') { out('No more instances found.\n'); ready(); return; }
   if(mode==='timeout' || mode==='kill') return;
   if(mode==='unknown') out('Z3 search is inconclusive: UNKNOWN: timeout (default optimization solver-check timeout=10000 ms). Pass --timeout <ms>; this is not a limit on total encoding or enumeration time.\n', 'stderr');
   if(mode==='encoding') out('Z3 search is inconclusive: encoding timeout reached before solver search\n', 'stderr');
   if(mode==='resource') out('Z3 search is inconclusive: UNKNOWN: resource limits\n', 'stderr');
   if(mode==='malformed') out('{"elements":broken}\n');
   if(mode==='shape') out('{"elements":[{"uid":"unknown$0"}]}\n');
   if(mode==='quit') { setTimeout(()=>{out('{"elements":[]}\n'); ready();},100); return; }
 }
 ready();
});`;
    const session = new NativeSession(process.execPath, ['-e', script, mode], { identity, source, requested: settings, closure, declarations: { declarations: [], error: null, temporal: false, objectives: [{ index: 0, direction: 'max', source: '<< max 1 >>', expression: '1', file: source.entry, line: 1 }] } }, {
      cwd: tmpdir(), timeoutMs: 1000, ...(options.signal ? { signal: options.signal } : {}),
      onOutput: event => { const match = /^command: (.*)\n$/.exec(event.text); if (match) commands.push(match[1]!); options.onOutput?.({ ...event, identity }); }
    }, async () => {});
    return { identity, requested: settings, session, imports: { end: 'exited', code: 0, signal: null, stdout: '', stderr: '' } };
  } };
  return { client, commands };
}
async function until(predicate: () => boolean) { const deadline = Date.now() + 5000; while (Date.now() < deadline) { if (predicate()) return; await delay(10); } assert.fail('session did not settle'); }
for (const mode of ['unknown', 'encoding', 'resource', 'malformed', 'shape', 'timeout', 'startup', 'kill', 'quit']) {
  // [utest->req~optimization-session~1]
  // [utest->req~search-limits~1]
  test(`${mode}: optimizer retains partial output and cannot certify completeness or continue after a failure`, async t => {
    const fake = fixture(mode), sessions = new SolverSessions({ client: fake.client }); t.after(() => sessions.close());
    const sessionId = crypto.randomUUID();
    sessions.start('owner', { sessionId, requestId: crypto.randomUUID(), source: { documentId: 'model', revision: 0, entry: 'model.cfr', files: { 'model.cfr': '<< max 1 >>\n' } }, settings: { tool: 'optimize', backend: 'choco', scope: 1, limit: 1 } });
    if (mode === 'kill' || mode === 'quit') { await until(() => fake.commands.includes('n')); sessions.action('owner', sessionId, crypto.randomUUID(), { kind: mode }); }
    await until(() => sessions.poll('owner', sessionId, 0).snapshot.state === 'closed');
    const { snapshot, events } = sessions.poll('owner', sessionId, 0);
    const expected = { unknown: 'inconclusive', encoding: 'inconclusive', resource: 'inconclusive', malformed: 'protocol-error', shape: 'protocol-error', timeout: 'timed-out', startup: 'timed-out', kill: 'killed', quit: 'instances' }[mode];
    assert.equal(snapshot.generation.outcome, expected);
    const interruption = snapshot.generation.interruption;
    assert.equal(interruption?.kind, ({ unknown: 'solver-timeout', encoding: 'encoding-timeout', resource: 'solver-unknown', timeout: 'command-timeout', startup: 'command-timeout', kill: 'killed' } as Record<string, string>)[mode]);
    if (interruption) assert.equal(interruption.stage, mode === 'startup' ? 'startup' : 'search');
    assert.equal(snapshot.generation.records, mode === 'startup' ? 0 : mode === 'shape' || mode === 'quit' ? 2 : 1);
    assert.ok(events.some(e => e.kind === 'output'));
    assert.ok(fake.commands.filter(c => c === 'n').length <= 1, 'a subsequent exhaustion marker cannot erase an earlier failure');
    assert.throws(() => sessions.action('owner', sessionId, crypto.randomUUID(), { kind: 'optimize' }), /closed/);
    const run = { session: { snapshot, records: events.flatMap(e => e.kind === 'solutions' ? e.records : []), connection: 'connected', message: null } } as unknown as RunView;
    if (mode === 'unknown') { assert.match(optimizationSummary(run), /Time per solver check/); assert.doesNotMatch(optimizationSummary(run), /Z3 encoding time limit reached/); }
    if (mode === 'encoding') assert.match(optimizationSummary(run), /Encoding time limit/);
    if (mode === 'timeout' || mode === 'startup') assert.match(optimizationSummary(run), /Service command deadline/);
    assert.match(optimizationSummary(run), /^Incomplete /); assert.doesNotMatch(optimizationSummary(run), /^Complete /);
  });
}

// [utest->req~search-limits~1]
test('host deadlines during bounds inspection and shutdown retain their real command stage and prior search outcome', async t => {
  for (const mode of ['bounds-timeout', 'shutdown']) {
    const fake = fixture(mode), sessions = new SolverSessions({ client: fake.client }); t.after(() => sessions.close());
    const sessionId = crypto.randomUUID();
    sessions.start('owner', { sessionId, requestId: crypto.randomUUID(), source: { documentId: 'model', revision: 0, entry: 'model.cfr', files: { 'model.cfr': '<< max 1 >>\n' } }, settings: { tool: 'optimize', backend: 'choco', scope: 1, limit: 1 } });
    await until(() => sessions.poll('owner', sessionId, 0).snapshot.state === 'closed');
    const { snapshot, events } = sessions.poll('owner', sessionId, 0);
    assert.equal(snapshot.generation.interruption?.kind, 'command-timeout');
    assert.equal(snapshot.generation.interruption?.stage, mode === 'shutdown' ? 'shutdown' : 'startup');
    const run = { session: { snapshot, records: events.flatMap(e => e.kind === 'solutions' ? e.records : []), connection: 'connected', message: null } } as unknown as RunView;
    if (mode === 'shutdown') { assert.equal(snapshot.generation.outcome, 'exhausted'); assert.match(optimizationSummary(run), /^Complete.*closing the solver/); }
    else { assert.notEqual(snapshot.generation.outcome, 'exhausted'); assert.match(optimizationSummary(run), /^Incomplete.*loading the model/); }
  }
});
