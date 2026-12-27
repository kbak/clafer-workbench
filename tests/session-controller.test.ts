import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { tmpdir } from "node:os";
import { SolverSessions } from "../server/sessions.ts";
import type { SessionStart, SessionToolchain } from "../server/sessions.ts";
import { NativeSession } from "../server/native-session.ts";
import { TOOLCHAIN } from "../src/toolchain/contract.ts";

function fixture() {
  let calls = 0;
  const native: NativeSession[] = [], commands: string[] = [];
  const client: SessionToolchain = { async openSession(source, settings, options = {}) {
    calls++;
    const identity = { runId: randomUUID(), documentId: source.documentId, revision: source.revision, sourceDigest: "fixture", toolchainRevision: TOOLCHAIN.revision };
    const closure = { inputDigest: "fixture", digest: "fixture", entry: "model.cfr", files: [] };
    const script = String.raw`
const frame = value => process.stdout.write(JSON.stringify(value)+'\n');
const out = text => frame({type:'output', stream:'stdout', data:Buffer.from(text).toString('base64')});
let boundary=0, instance=0;
const ready = () => { out('\nChoco> '); frame({type:'ready',boundary:boundary++}); };
const solution = () => out(JSON.stringify({elements:[{uid:'A$'+instance++}]})+'\n');
process.on('SIGTERM',()=>{});
solution(); ready();
require('node:readline').createInterface({input:process.stdin}).on('line', line => {
 out('command: '+line+'\n');
 if(line==='q') { frame({type:'returned'}); process.exit(0); }
 if(line==='n') { out('searching\n'); setTimeout(()=>{solution();ready();},150); return; }
 if(line==='scope') out('Global scope = 1\n  A scope = 1\n');
 if(line==='O') out(" 'm'axInt   127\n");
 ready();
});`;
    const session = new NativeSession(process.execPath, ["-e", script], { identity, source, requested: settings, closure, declarations: { declarations: [], error: null } }, {
      cwd: tmpdir(), ...(options.signal ? { signal: options.signal } : {}), ...(options.maxOutputBytes ? { maxOutputBytes: options.maxOutputBytes } : {}),
      onOutput: event => {
        const command = /^command: (.*)\n$/.exec(event.text); if (command) commands.push(command[1]!);
        options.onOutput?.({ ...event, identity });
      },
    }, async () => {});
    native.push(session);
    return { identity, requested: settings, imports: { end: "exited", code: 0, signal: null, stdout: "", stderr: "" }, session };
  } };
  return { client, native, commands, get calls() { return calls; } };
}
function input(): SessionStart { return { sessionId: randomUUID(), requestId: randomUUID(), source: {
  documentId: "draft", revision: 7, entry: "model.cfr", files: { "model.cfr": "A ?\n" },
}, settings: { backend: "choco", tool: "ide", scope: 1, limit: 1 } }; }
async function until(sessions: SolverSessions, id: string, predicate: (poll: ReturnType<SolverSessions["poll"]>) => boolean) {
  const end = Date.now() + 5000;
  let current;
  do { current = sessions.poll("owner", id, 0); if (predicate(current)) return current; await delay(10); } while (Date.now() < end);
  assert.fail(JSON.stringify(current?.snapshot));
}

// [utest->req~session-recovery~1]
// [utest->req~session-controls~1]
// [utest->req~configuration-batches~1]
test("request retries cannot restart or advance a session twice; ownership and source remain stable", async t => {
  const fake = fixture(), sessions = new SolverSessions({ client: fake.client }); t.after(() => sessions.close());
  const start = input(); sessions.start("owner", start);
  sessions.start("owner", structuredClone(start));
  const initial = await until(sessions, start.sessionId, p => p.snapshot.state === "ready");
  assert.equal(fake.calls, 1); assert.equal(initial.snapshot.generation.records, 1);
  assert.deepEqual(initial.snapshot.request.batch, { requested: 1, completed: 1 });
  assert.throws(() => sessions.start("owner", { ...start, source: { ...start.source, revision: 8 } }), /different work/);
  assert.throws(() => sessions.poll("foreign", start.sessionId, 0), /belongs to this tab/);
  const requestId = randomUUID(); sessions.action("owner", start.sessionId, requestId, { kind: "next", count: 1 });
  sessions.action("owner", start.sessionId, requestId, { count: 1, kind: "next" });
  assert.throws(() => sessions.action("owner", start.sessionId, requestId, { kind: "next", count: 2 }), /different work/);
  assert.throws(() => sessions.action("owner", start.sessionId, randomUUID(), { kind: "next", count: 1 }), /busy/);
  const done = await until(sessions, start.sessionId, p => p.snapshot.state === "ready");
  sessions.action("owner", start.sessionId, requestId, { kind: "next", count: 1 });
  assert.equal(fake.commands.filter(command => command === "n").length, 1);
  assert.equal(done.snapshot.generation.records, 2);
  assert.deepEqual(done.snapshot.request.batch, { requested: 1, completed: 1 });
  assert.deepEqual(sessions.poll("owner", start.sessionId, 0).snapshot.request.batch, done.snapshot.request.batch);
  const cursor = initial.cursor, replay = sessions.poll("owner", start.sessionId, cursor);
  assert.deepEqual(replay.events.map(e => e.cursor), replay.events.map((_, i) => cursor + i + 1));
  assert.ok(replay.events.some(e => e.kind === "solutions" && e.identity.revision === 7));
  assert.deepEqual(sessions.poll("owner", start.sessionId, cursor).events, replay.events);
  assert.throws(() => sessions.poll("owner", start.sessionId, replay.snapshot.cursor + 1), /cursor/);
  const mutated = sessions.poll("owner", start.sessionId, 0); Object.assign(mutated.snapshot.generation, { revision: 999 });
  assert.equal(sessions.poll("owner", start.sessionId, 0).snapshot.generation.revision, 7);
});

// [utest->req~session-controls~1]
// [utest->req~configuration-batches~1]
test("Stop finishes the current search and retains enumeration; queued Quit closes normally", async t => {
  const fake = fixture(), sessions = new SolverSessions({ client: fake.client }); t.after(() => sessions.close());
  const start = input(); sessions.start("owner", start); await until(sessions, start.sessionId, p => p.snapshot.state === "ready");
  sessions.action("owner", start.sessionId, randomUUID(), { kind: "next", count: 10 });
  await until(sessions, start.sessionId, p => p.events.some(e => e.kind === "output" && e.output.text.includes("searching")));
  sessions.action("owner", start.sessionId, randomUUID(), { kind: "stop" });
  const stopped = await until(sessions, start.sessionId, p => p.snapshot.state === "ready");
  assert.deepEqual(stopped.snapshot.request.batch, { requested: 10, completed: 1 });
  assert.equal(stopped.snapshot.request.status, "stopped"); assert.equal(stopped.snapshot.generation.records, 2);
  assert.equal(fake.native[0]!.alive, true);
  sessions.action("owner", start.sessionId, randomUUID(), { kind: "next", count: 10 });
  await until(sessions, start.sessionId, p => p.events.filter(e => e.kind === "output" && e.output.text.includes("searching")).length === 2);
  sessions.action("owner", start.sessionId, randomUUID(), { kind: "quit" });
  const quit = await until(sessions, start.sessionId, p => p.snapshot.state === "closed");
  assert.deepEqual(quit.snapshot.request.batch, { requested: 10, completed: 1 });
  assert.equal(quit.snapshot.generation.records, 3); assert.equal(quit.snapshot.exit?.code, 0);
  assert.equal(quit.events.at(-1)?.kind, "closed"); assert.equal(fake.commands.at(-1), "q");
  assert.equal(fake.commands.filter(command => command === "n").length, 2);
  assert.throws(() => sessions.action("owner", start.sessionId, randomUUID(), { kind: "next", count: 1 }), /closed/);
});

// [utest->req~session-controls~1]
// [utest->req~session-recovery~1]
// [utest->req~configuration-batches~1]
test("Kill interrupts an active command and preserves earlier records and the actual signal", async t => {
  const fake = fixture(), sessions = new SolverSessions({ client: fake.client }); t.after(() => sessions.close());
  const start = input(); sessions.start("owner", start); await until(sessions, start.sessionId, p => p.snapshot.state === "ready");
  sessions.action("owner", start.sessionId, randomUUID(), { kind: "next", count: 10 });
  await until(sessions, start.sessionId, p => p.events.some(e => e.kind === "output" && e.output.text.includes("searching")));
  sessions.action("owner", start.sessionId, randomUUID(), { kind: "kill" });
  const killed = await until(sessions, start.sessionId, p => p.snapshot.state === "closed");
  assert.deepEqual(killed.snapshot.request.batch, { requested: 10, completed: 0 });
  assert.equal(killed.snapshot.exit?.end, "killed"); assert.equal(killed.snapshot.generation.records, 1);
  if (process.platform !== "win32") assert.equal(killed.snapshot.exit?.signal, "SIGKILL");
  assert.equal(killed.snapshot.exit?.code, null); assert.equal(fake.native[0]!.alive, false);
});

// [utest->req~session-recovery~1]
test("bounded retention rejects evicted-session retries instead of restarting them", async t => {
  const fake = fixture(), sessions = new SolverSessions({ client: fake.client, maxActive: 1, maxRetained: 1 }); t.after(() => sessions.close());
  const first = input(); sessions.start("owner", first);
  assert.throws(() => sessions.start("owner", input()), /active solver-session limit/);
  await until(sessions, first.sessionId, p => p.snapshot.state === "ready");
  sessions.action("owner", first.sessionId, randomUUID(), { kind: "quit" });
  await until(sessions, first.sessionId, p => p.snapshot.state === "closed");
  const second = input(); sessions.start("owner", second);
  assert.throws(() => sessions.poll("owner", first.sessionId, 0), /No retained/);
  assert.throws(() => sessions.start("owner", first), /expired/);
  await until(sessions, second.sessionId, p => p.snapshot.state === "ready");
  assert.equal(fake.calls, 2);
});

// [utest->req~session-recovery~1]
test("a disconnected lease closes its process; polling itself does not repeat work", async t => {
  const fake = fixture(), sessions = new SolverSessions({ client: fake.client, leaseMs: 150 }); t.after(() => sessions.close());
  const start = input(); sessions.start("owner", start);
  await until(sessions, start.sessionId, p => p.snapshot.state === "ready");
  await fake.native[0]!.closed;
  const expired = sessions.poll("owner", start.sessionId, 0);
  assert.equal(expired.snapshot.state, "closed");
  assert.ok(expired.events.some(e => e.kind === "closed" && e.reason === "expired"));
  assert.equal(fake.calls, 1); assert.equal(fake.native[0]!.alive, false);
});

// [utest->req~session-recovery~1]
test("output retention exhaustion is explicit and shutdown leaves no owned process alive", async () => {
  const fake = fixture(), sessions = new SolverSessions({ client: fake.client, historyBytes: 2048 });
  const start = input(); sessions.start("owner", start);
  try {
    const closed = await until(sessions, start.sessionId, p => p.snapshot.state === "closed");
    assert.ok(closed.events.some(e => e.kind === "closed" && (e.reason === "output-limit" || e.exit?.end === "output-limit")));
  } finally { await sessions.close(); }
  assert.ok(fake.native.every(session => !session.alive));
  assert.throws(() => sessions.start("owner", input()), /closing/);
});

// [utest->req~session-reload~1]
test("an expired reload target cancels its candidate and cannot be promoted by a late startup", async t => {
  const fake = fixture(); let preparing = false, cancelled!: () => void;
  const cancellation = new Promise<void>(resolve => { cancelled = resolve; });
  const sessions = new SolverSessions({ leaseMs: 300, client: { async openSession(...args) {
    if (args[0].revision === 8) {
      preparing = true;
      await new Promise<void>(resolve => { if (args[2]?.signal?.aborted) resolve(); else args[2]?.signal?.addEventListener("abort", () => { cancelled(); resolve(); }, { once: true }); });
    }
    return fake.client.openSession(...args);
  } } }); t.after(() => sessions.close());
  const first = input(); sessions.start("owner", first); await until(sessions, first.sessionId, p => p.snapshot.state === "ready");
  const candidate = { ...first, sessionId: randomUUID(), requestId: randomUUID(), source: { ...first.source, revision: 8 },
    imports: { inputDigest: "fixture", digest: "fixture", entry: "model.cfr", files: [] }, reloadFrom: first.sessionId };
  sessions.start("owner", candidate);
  await until(sessions, first.sessionId, () => preparing);
  await cancellation;
  const closed = await until(sessions, candidate.sessionId, p => p.snapshot.state === "closed");
  assert.equal(closed.snapshot.reload!.status, "failed"); assert.equal(closed.snapshot.generation.records, 0);
  await fake.native[0]!.closed;
  const expired = sessions.poll("owner", first.sessionId, 0);
  assert.ok(expired.events.some(e => e.kind === "closed" && e.reason === "expired"));
  assert.ok(fake.native.every(process => !process.alive));
});
