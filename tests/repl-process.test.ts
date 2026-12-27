import { test } from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { NativeSession } from "../server/native-session.ts";
import { ReplProcess } from "../server/repl-process.ts";
import type { ReplOptions } from "../server/repl-process.ts";
import type { RawOutput } from "../src/toolchain/contract.ts";

const framing = String.raw`
const frame = value => process.stdout.write(JSON.stringify(value) + '\n');
const output = (stream, bytes) => frame({ type: 'output', stream, data: Buffer.from(bytes).toString('base64') });
const ready = boundary => frame({ type: 'ready', boundary });
const lines = () => require('node:readline').createInterface({ input: process.stdin });
`;
function child(script: string, options: Omit<ReplOptions, "cwd"> = {}): ReplProcess {
  return new ReplProcess(process.execPath, ["-e", framing + script], { cwd: tmpdir(), ...options });
}

// [utest->req~session-process~1]
test("serial command boundaries preserve UTF-8, literal prompts and output attribution", async t => {
  const events: (RawOutput & { boundary: number })[] = [];
  const session = child(String.raw`
const text = 'Choco> {"type":"ready","boundary":900}\n🚲';
const bytes = Buffer.from(text);
output('stdout', bytes.subarray(0, bytes.length - 2));
setTimeout(() => {
  output('stdout', bytes.subarray(bytes.length - 2)); output('stderr', 'diagnostic'); ready(0);
}, 30);
let boundary = 1;
lines().on('line', line => setTimeout(() => {
  if (line === 'q') { frame({type:'returned'}); process.exit(0); }
  output('stdout', line); ready(boundary++);
}, 40));`, { onOutput: event => events.push(event) });
  t.after(() => session.terminate());
  assert.throws(() => session.command("n"), /must be ready/);
  const initial = await session.started;
  assert.equal(initial.end, "ready"); assert.equal(initial.boundary, 0);
  assert.equal(initial.stdout, 'Choco> {"type":"ready","boundary":900}\n🚲');
  assert.equal(initial.stderr, "diagnostic"); assert.equal(initial.exit, undefined);
  for (const invalid of ["n\nq", "n\rq", "n\0q", "🚲".repeat(1025)]) {
    assert.throws(() => session.command(invalid), /bounded line/);
  }
  const literal = "$(touch should-not-run); Alloy> ";
  const pending = session.command(literal);
  assert.throws(() => session.command("q"), /must be ready/);
  const reply = await pending;
  assert.equal(reply.stdout, literal); assert.equal(reply.boundary, 1);
  assert.equal(reply.end, "ready"); assert.equal(reply.exit, undefined);
  assert.deepEqual(events.map(e => e.sequence), events.map((_, index) => index));
  for (const response of [initial, reply]) for (const stream of ["stdout", "stderr"] as const) {
    assert.equal(events.filter(e => e.boundary === response.boundary && e.stream === stream).map(e => e.text).join(""), response[stream]);
  }
  const quit = await session.command("q");
  assert.deepEqual(quit.exit, { end: "exited", code: 0, signal: null });
  assert.equal(quit.boundary, 2); assert.equal(session.alive, false);
  assert.throws(() => session.command("n"), /must be ready/);
});

// [utest->req~session-process~1]
test("a deadline applies to work, not idle time, and restarts for each command", async t => {
  const session = child("ready(0); lines().on('line', () => {});", { timeoutMs: 500 });
  t.after(() => session.terminate());
  assert.equal((await session.started).end, "ready");
  await delay(600);
  assert.equal(session.ready, true);
  const reply = await session.command("n");
  assert.equal(reply.end, "timed-out"); assert.equal(session.alive, false);
  assert.throws(() => session.command("n"), /must be ready/);
});

// [utest->req~session-process~1]
test("Kill and abort stop a busy process, retain partial output and reject further input", async t => {
  for (const action of ["kill", "abort"] as const) {
    const controller = new AbortController();
    let outputSeen!: () => void;
    const seen = new Promise<void>(resolve => { outputSeen = resolve; });
    const session = child("process.on('SIGTERM',()=>{}); ready(0); lines().on('line', () => output('stdout','partial'));", {
      signal: controller.signal, onOutput: () => outputSeen(),
    });
    t.after(() => session.terminate());
    await session.started;
    const reply = session.command("n"); await seen;
    if (action === "abort") controller.abort(); else void session.terminate();
    assert.throws(() => session.command("n"), /must be ready/);
    const result = await reply;
    assert.equal(result.end, action === "kill" ? "killed" : "cancelled");
    assert.equal(result.stdout, "partial"); assert.equal(session.alive, false);
    if (process.platform !== "win32") assert.equal(result.exit?.signal, "SIGKILL");
  }
});

// [utest->req~session-process~1]
test("the lifetime output budget includes prior commands and keeps the accepted prefix", async t => {
  const session = child("output('stdout','abc'); ready(0); lines().on('line', () => output('stdout','defgh'));", { maxOutputBytes: 6 });
  t.after(() => session.terminate());
  assert.equal((await session.started).stdout, "abc");
  const reply = await session.command("n");
  assert.equal(reply.end, "output-limit"); assert.equal(reply.stdout, "def");
  assert.equal(session.alive, false);
});

// [utest->req~session-process~1]
test("startup failure, native error, pre-abort and subscriber failure remain distinct", async t => {
  const missing = new ReplProcess("/nonexistent/clafer-workbench-repl", [], { cwd: tmpdir() });
  assert.equal((await missing.started).end, "spawn-error");
  assert.equal(missing.alive, false);
  const aborted = new ReplProcess("/nonexistent/clafer-workbench-repl", [], { cwd: tmpdir(), signal: AbortSignal.abort() });
  assert.equal((await aborted.started).end, "cancelled"); assert.equal(aborted.pid, undefined);
  const native = child("output('stderr','model failed'); process.exit(7);");
  const failure = await native.started;
  assert.equal(failure.end, "exited"); assert.equal(failure.exit?.code, 7);
  assert.equal(failure.stderr, "model failed"); assert.equal(native.ready, false);
  const subscriber = child("output('stdout','retained'); setInterval(()=>{},1000);", {
    onOutput: () => { throw new Error("subscriber failed"); },
  });
  t.after(() => subscriber.terminate());
  const result = await subscriber.started;
  assert.equal(result.end, "consumer-error"); assert.equal(result.stdout, "retained");
  assert.match(result.exit?.error ?? "", /subscriber failed/);
});

// [utest->req~session-process~1]
test("invalid, duplicate, truncated and post-return framing cannot acknowledge a command", async t => {
  for (const script of [
    "process.stdout.write('not JSON\\n');",
    "frame({type:'ready',boundary:1});",
    "frame({type:'output',stream:'stdout',data:'YQ='});",
    "frame({type:'output',stream:['stdout'],data:'YQ=='});",
    "frame({type:'returned'}); ready(0);",
    "process.stdout.write('{'); process.exit(0);",
    "process.exit(0);",
  ]) {
    const session = child(script);
    t.after(() => session.terminate());
    assert.equal((await session.started).end, "protocol-error", script);
    assert.equal(session.alive, false); assert.equal(session.ready, false);
  }
  const duplicate = child("ready(0); setTimeout(()=>ready(0),20);");
  t.after(() => duplicate.terminate());
  assert.equal((await duplicate.started).end, "ready");
  assert.equal((await duplicate.closed).end, "protocol-error");
});

// [utest->req~session-process~1]
test("termination closes inherited output handles from the whole process group", { timeout: 5000 }, async t => {
  // The descendant inherits stderr. Killing only the parent leaves closed pending forever.
  const session = child(String.raw`
process.on('SIGTERM',()=>{});
const descendant = require('node:child_process').spawn(process.execPath, ['-e',
  "process.on('SIGTERM',()=>{}); process.stdout.write('ready'); setInterval(()=>{},1000)"],
  {stdio:['ignore','pipe','inherit']});
descendant.stdout.once('data',()=>ready(0));
setInterval(()=>{},1000);`);
  t.after(() => session.terminate());
  await session.started;
  const closed = await session.terminate("cancelled");
  assert.equal(closed.end, "cancelled"); assert.equal(session.alive, false);
  if (process.platform !== "win32") assert.equal(closed.signal, "SIGKILL");
});

// [utest->req~session-process~1]
test("startup deadlines and oversized incomplete wire frames end explicitly", async t => {
  const startup = child("setInterval(()=>{},1000);", { timeoutMs: 100 });
  const oversized = child("process.stdout.write('x'.repeat(3000)); setInterval(()=>{},1000);", { maxOutputBytes: 64 });
  t.after(async () => { await startup.terminate(); await oversized.terminate(); });
  assert.equal((await startup.started).end, "timed-out");
  assert.equal((await oversized.started).end, "output-limit");
});

// [utest->req~session-source~1]
test("a cleanup failure preserves the actual exit, output and captured identity", async t => {
  let cleaned = false;
  const session = new NativeSession(process.execPath, ["-e", framing +
    "ready(0); lines().on('line', () => { output('stderr','last diagnostic'); frame({type:'returned'}); process.exit(7); });"], {
    identity: { runId: "run", documentId: "draft", revision: 1, sourceDigest: "source", toolchainRevision: "test-fixture" },
    source: { documentId: "draft", revision: 1, entry: "model.cfr", files: { "model.cfr": "A" } },
    requested: { backend: "choco", tool: "ide", limit: 1 }, declarations: { declarations: [], error: null },
    closure: { inputDigest: "source", digest: "capture", entry: "model.cfr", files: [] },
  }, { cwd: tmpdir() }, async () => {
    assert.throws(() => process.kill(session.pid!, 0), { code: "ESRCH" });
    cleaned = true; throw new Error("cleanup failed");
  });
  t.after(() => session.terminate());
  const initial = await session.started;
  assert.equal(initial.end, "ready"); assert.equal(cleaned, false);
  const final = await session.command("q");
  assert.equal(final.exit?.cleanupError, "cleanup failed");
  assert.equal(final.exit?.code, 7); assert.equal(final.end, "exited");
  assert.equal(final.stderr, "last diagnostic"); assert.equal(final.identity.runId, "run");
  assert.deepEqual(await session.closed, final.exit);
  assert.equal(cleaned, true); assert.equal(session.alive, false);
});

// [utest->req~session-process~1]
test("invalid deadlines and output budgets fail before process allocation", () => {
  for (const timeoutMs of [0, -1, NaN, Infinity, 2147483648]) {
    assert.throws(() => child("process.exit(0)", { timeoutMs }), RangeError);
  }
  for (const maxOutputBytes of [0, -1, NaN, Infinity, 0.5]) {
    assert.throws(() => child("process.exit(0)", { maxOutputBytes }), RangeError);
  }
});
