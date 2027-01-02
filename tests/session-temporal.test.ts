import { test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { ClaferToolchain, installationFromRoot } from "../server/toolchain.ts";
import { SolverSessions } from "../server/sessions.ts";
import type { SessionAction, ResolvedBackend } from "../src/sessions/contract.ts";
import { temporalSolutions } from "../server/temporal.ts";
import type { NativeSessionReply } from "../server/native-session.ts";
const root = process.env.CLAFER_TOOLCHAIN_ROOT; if (!root) throw new Error("Native toolchain required");
const native = new ClaferToolchain(installationFromRoot(root));
const source = (text: string, revision = 0) => ({ documentId: "temporal", revision, entry: "model.cfr", files: { "model.cfr": text } });
const model = '//# OPTIONS --tl=3\nfinal Feature ?\nMachine\n  xor mode\n    initial idle\n    active\n  [ mode.idle --> mode.active ]\nFlag ?\n';
function harness(sessions: SolverSessions, id: string) {
  const poll = () => sessions.poll("owner", id, 0);
  const ready = async () => {
    for (let i = 0; i < 1000; i++) { const p = poll(); if (p.snapshot.state === "ready") return p; if (p.snapshot.state === "closed") assert.fail(JSON.stringify(p)); await delay(10); }
    assert.fail(JSON.stringify(poll()));
  };
  return { poll, ready, async act(action: SessionAction, requestId = crypto.randomUUID()) { sessions.action("owner", id, requestId, action); return ready(); } };
}
const records = (p: ReturnType<SolverSessions["poll"]>) => p.events.flatMap(event => event.kind === "solutions" ? event.records : []);
function open(sessions: SolverSessions, backend: ResolvedBackend, text = model, tool: "ide" | "configure" = "ide") {
  const input = { sessionId: crypto.randomUUID(), requestId: crypto.randomUUID(), source: source(text), settings: { backend, tool, scope: 1, limit: 1 } };
  sessions.start("owner", input); return { input, ...harness(sessions, input.sessionId) };
}

for (const backend of ["alloy", "z3"] as const) {
  // [utest->req~temporal-controls~1]
  test(`${backend}: Fork preserves its selected prefix, configuration changes final choices, and replay cannot advance twice`, async t => {
    const commands: string[] = [];
    const sessions = new SolverSessions({ client: { async openSession(...args) {
      const opened = await native.openSession(...args);
      if (opened.session) { const original = opened.session.command.bind(opened.session); opened.session.command = line => { commands.push(line); return original(line); }; }
      return opened;
    } } }); t.after(() => sessions.close());
    const run = open(sessions, backend), first = await run.ready();
    assert.equal(first.snapshot.generation.bounds!.traceLength, 3);
    const current = first.snapshot.generation.currentTrace!; assert.ok(current.states >= 2); assert.equal(current.ordinal, 1);
    const commandCount = commands.length;
    const outOfRangeFork = backend === "alloy" ? Math.min(current.states, 2) + 1 : current.states;
    for (const action of [{ kind: "fork", state: outOfRangeFork, ordinal: 1, boundsRevision: 0 }, { kind: "fork", state: 1, ordinal: 99, boundsRevision: 0 }, { kind: "next-configuration", ordinal: 1, boundsRevision: 1 }]) assert.throws(() => sessions.action("owner", run.input.sessionId, crypto.randomUUID(), action));
    assert.equal(commands.length, commandCount);
    const requestId = crypto.randomUUID(), action = { kind: "fork" as const, state: 1, ordinal: 1, boundsRevision: 0 };
    sessions.action("owner", run.input.sessionId, requestId, action);
    assert.throws(() => sessions.action("owner", run.input.sessionId, crypto.randomUUID(), { kind: "next", count: 1 }), /busy/);
    assert.throws(() => sessions.action("another-owner", run.input.sessionId, crypto.randomUUID(), action), /belongs to this tab/);
    const forked = await run.ready(); assert.equal(forked.snapshot.generation.outcome, "instances");
    assert.equal(records(forked).length, 2);
    const a = JSON.parse(records(first)[0]!.json), b = JSON.parse(records(forked)[1]!.json);
    assert.deepEqual(b.states.slice(0, 1), a.states.slice(0, 1), "Fork keeps the states before k with their concrete identities");
    assert.notDeepEqual(b, a); assert.ok(b.loop >= 0 && b.loop < b.states.length);
    sessions.action("owner", run.input.sessionId, requestId, action);
    assert.equal(commands.filter(line => line === "fork 1").length, 1);
    assert.throws(() => sessions.action("owner", run.input.sessionId, crypto.randomUUID(), action), /active trace/);
    const next = await run.act({ kind: "next-configuration", ordinal: 2, boundsRevision: 0 });
    assert.equal(next.snapshot.generation.outcome, "instances");
    const c = JSON.parse(records(next).at(-1)!.json), feature = (trace: any) => trace.states[0].elements.some((item: any) => item.ident === "Feature");
    assert.notEqual(feature(c), feature(b), "Next configuration changes the time-invariant feature, not just a later state");
    assert.equal((await run.act({ kind: "next-configuration", ordinal: 3, boundsRevision: 0 })).snapshot.generation.outcome, "no-other-configuration");
    const originalRecord = run.poll().events.filter(event => event.kind === "solutions").at(-1)!;
    const changed = await run.act({ kind: "trace-length", value: 2 });
    assert.equal(changed.snapshot.generation.bounds!.traceLength, 2); assert.equal(changed.snapshot.generation.boundsRevision, 1); assert.equal(changed.snapshot.generation.currentTrace, null);
    assert.deepEqual(changed.events.filter(event => event.kind === "solutions").at(-1), originalRecord);
    assert.throws(() => sessions.action("owner", run.input.sessionId, crypto.randomUUID(), { kind: "fork", state: 0, ordinal: 3, boundsRevision: 0 }), /active trace/);
    const after = await run.act({ kind: "next", count: 1 }); assert.equal(after.snapshot.generation.currentTrace!.boundsRevision, 1);
    assert.ok(after.snapshot.generation.currentTrace!.states <= 2);
    await run.act({ kind: "named-scope", uid: "Flag", value: 0 });
    assert.equal(run.poll().snapshot.generation.currentTrace, null);
  });

  // [utest->req~temporal-controls~1]
  test(`${backend}: absent Fork/configuration alternatives are not global infeasibility and trace bounds survive reload`, async t => {
    const sessions = new SolverSessions({ client: native }); t.after(() => sessions.close());
    const text = '//# OPTIONS --tl=1\nA\n[ G some A ]\n';
    const run = open(sessions, backend, text); await run.ready();
    assert.equal((await run.act({ kind: "fork", state: 0, ordinal: 1, boundsRevision: 0 })).snapshot.generation.outcome, "no-fork-alternative");
    assert.equal((await run.act({ kind: "next-configuration", ordinal: 1, boundsRevision: 0 })).snapshot.generation.outcome, "no-other-configuration");
    assert.equal((await run.act({ kind: "next", count: 1 })).snapshot.generation.outcome, "exhausted");
    await run.act({ kind: "trace-length", value: 4 });
    const updated = source(text.replace('=1', '=2') + '// revised\n', 1);
    const compiled = await native.compileAll(updated);
    assert.ok(compiled.closure);
    const candidate = { ...run.input, imports: compiled.closure, sessionId: crypto.randomUUID(), requestId: crypto.randomUUID(), source: updated, reloadFrom: run.input.sessionId };
    sessions.start("owner", candidate); const reloaded = await harness(sessions, candidate.sessionId).ready();
    assert.equal(reloaded.snapshot.reload!.status, "committed"); assert.equal(reloaded.snapshot.generation.launch!.traceLength, 4);
    assert.equal(reloaded.snapshot.generation.bounds!.traceLength, 4);
    assert.ok(reloaded.events.filter(event => event.kind === "solutions").every(event => event.bounds!.traceLength === 4));
    assert.equal(reloaded.snapshot.generation.currentTrace!.ordinal, 1);
  });
}

// [utest->req~temporal-controls~1]
test("static sessions and Configurator reject temporal IDE commands; malformed/error output cannot claim no alternative", async t => {
  const sessions = new SolverSessions({ client: native }); t.after(() => sessions.close());
  for (const backend of ["choco", "alloy", "z3"] as const) {
    const run = open(sessions, backend, 'A\n'); const first = await run.ready();
    assert.equal(first.snapshot.generation.bounds!.traceLength, undefined); assert.equal(first.snapshot.generation.currentTrace, null);
    assert.throws(() => sessions.action("owner", run.input.sessionId, crypto.randomUUID(), { kind: "trace-length", value: 2 }), /temporal IDE/);
  }
  const config = open(sessions, "alloy", '//# OPTIONS --tl=3\nA\n[ G some A ]\n', "configure");
  assert.equal((await config.ready()).snapshot.generation.bounds!.traceLength, 1);
  assert.throws(() => sessions.action("owner", config.input.sessionId, crypto.randomUUID(), { kind: "trace-length", value: 2 }), /temporal IDE/);
  const reply = { end: "ready", stdout: "No other configuration within the scopes.\nZ3> ", stderr: "" } as NativeSessionReply;
  assert.equal(temporalSolutions(reply, 1, "next-configuration").outcome, "no-other-configuration");
  assert.equal(temporalSolutions({ ...reply, stdout: '{broken\n' + reply.stdout }, 1, "next-configuration").outcome, "protocol-error");
  assert.equal(temporalSolutions({ ...reply, stderr: 'native error' }, 1, "next-configuration").outcome, "protocol-error");
  assert.equal(temporalSolutions({ ...reply, end: "timed-out" }, 1, "next-configuration").outcome, "timed-out");
});

for (const backend of ["alloy", "z3"] as const) {
  // [utest->req~temporal-controls~1]
  test(`${backend}: acknowledged trace length changes actual satisfiability and startup overrides source options`, async t => {
    const sessions = new SolverSessions({ client: native }); t.after(() => sessions.close());
    const text = '//# OPTIONS --tl=3\nMachine\n  xor mode\n    initial idle\n    active\n  [ mode.idle --> mode.active ]\n';
    const input = { sessionId: crypto.randomUUID(), requestId: crypto.randomUUID(), source: source(text), settings: { backend, tool: "ide" as const, scope: 1, limit: 1, traceLength: 1 } };
    sessions.start("owner", input); const run = harness(sessions, input.sessionId), first = await run.ready();
    assert.equal(first.snapshot.generation.bounds!.traceLength, 1); assert.equal(first.snapshot.generation.outcome, "infeasible-within-bounds");
    assert.equal(first.snapshot.generation.currentTrace, null); assert.equal(records(first).length, 0);
    await run.act({ kind: "trace-length", value: 2 });
    const after = await run.act({ kind: "next", count: 1 });
    assert.equal(after.snapshot.generation.outcome, "instances"); assert.equal(after.snapshot.generation.currentTrace!.states, 2);
    assert.equal(after.snapshot.generation.bounds!.traceLength, 2);
    assert.match(records(after)[0]!.json, /idle/); assert.match(records(after)[0]!.json, /active/);
    await run.act({ kind: "trace-length", value: 1 });
    await run.act({ kind: "default-scope", value: 2 });
    assert.equal((await run.act({ kind: "next", count: 1 })).snapshot.generation.outcome, "infeasible-within-bounds", "Scope changes retain the actual runtime trace bound");
    assert.equal(run.poll().snapshot.generation.bounds!.traceLength, 1);
    if (backend === "alloy") {
      await run.act({ kind: "max-int", value: 8 });
      assert.equal((await run.act({ kind: "next", count: 1 })).snapshot.generation.outcome, "infeasible-within-bounds", "Integer changes retain the actual runtime trace bound");
    }
  });
}

// [utest->req~temporal-controls~1]
test("missing native length acknowledgement leaves an unknown bound and retains previous trace evidence", async t => {
  const sessions = new SolverSessions({ client: { async openSession(...args) {
    const opened = await native.openSession(...args);
    if (opened.session) { const original = opened.session.command.bind(opened.session); opened.session.command = async line => {
      const reply = await original(line); return line === "tl 2" ? { ...reply, stdout: reply.stdout.replace("Maximum trace length = 2", "Maximum trace length = 3") } : reply;
    }; }
    return opened;
  } } }); t.after(() => sessions.close());
  const run = open(sessions, "z3"), before = await run.ready(), after = await run.act({ kind: "trace-length", value: 2 });
  assert.equal(after.snapshot.request.status, "failed"); assert.match(after.snapshot.message!, /not acknowledged/);
  assert.equal(after.snapshot.generation.bounds, null); assert.equal(after.snapshot.generation.currentTrace, null);
  assert.deepEqual(records(after), records(before));
  assert.throws(() => sessions.action("owner", run.input.sessionId, crypto.randomUUID(), { kind: "fork", state: 0, ordinal: 1, boundsRevision: 0 }), /active trace/);
  assert.equal((await run.act({ kind: "bounds" })).snapshot.generation.bounds!.traceLength, null);
  assert.equal((await run.act({ kind: "trace-length", value: 3 })).snapshot.generation.bounds!.traceLength, 3);
});

// [utest->req~temporal-controls~1]
test("Alloy's length-1 trace for final-only temporal syntax retains temporal controls while static models reject them", async t => {
  const sessions = new SolverSessions({ client: native }); t.after(() => sessions.close());
  const run = open(sessions, "alloy", '//# OPTIONS --tl=1\nfinal A\n[ G some A ]\n'), loaded = await run.ready();
  assert.equal(records(loaded)[0]!.kind, "trace"); assert.deepEqual(loaded.snapshot.generation.currentTrace, { states: 1, loop: 0, ordinal: 1, boundsRevision: 0 });
  assert.equal(loaded.snapshot.generation.bounds!.traceLength, 1); assert.equal(loaded.snapshot.generation.temporal, true);
  const staticRun = open(sessions, "alloy", 'A\n'), staticLoaded = await staticRun.ready();
  assert.equal(records(staticLoaded)[0]!.kind, "instance"); assert.equal(staticLoaded.snapshot.generation.currentTrace, null);
  assert.equal(staticLoaded.snapshot.generation.bounds!.traceLength, undefined); assert.equal(staticLoaded.snapshot.generation.temporal, false);
  assert.throws(() => sessions.action("owner", staticRun.input.sessionId, crypto.randomUUID(), { kind: "trace-length", value: 2 }), /temporal IDE/);
  assert.throws(() => sessions.action("owner", staticRun.input.sessionId, crypto.randomUUID(), { kind: "fork", state: 0, ordinal: 1, boundsRevision: 0 }), /temporal IDE/);
});

// [utest->req~temporal-controls~1]
test("native import options determine initial bounds and an incompatible reload keeps the previous session", async t => {
  const sessions = new SolverSessions({ client: native }); t.after(() => sessions.close());
  const imported = source('//# OPTIONS --tl=2 --import=lib.cfr\nMachine\n  xor mode\n    initial idle\n    active\n  [ mode.idle --> mode.active ]\n');
  const input = { sessionId: crypto.randomUUID(), requestId: crypto.randomUUID(),
    source: { ...imported, files: { ...imported.files,
      'lib.cfr': '//# OPTIONS --tl=4\nExtra ?\n',
    } }, settings: { backend: "alloy" as const, tool: "ide" as const, scope: 1, limit: 1 } };
  sessions.start("owner", input); const old = harness(sessions, input.sessionId), initial = await old.ready();
  assert.equal(initial.snapshot.generation.bounds!.traceLength, 4, "Native import combination wins over the entry's smaller bound");
  await old.act({ kind: "trace-length", value: 2 });
  const changed = source("Static\n", 1), compiled = await native.compileAll(changed); assert.ok(compiled.closure);
  const candidate = { ...input, sessionId: crypto.randomUUID(), requestId: crypto.randomUUID(), source: changed, imports: compiled.closure, reloadFrom: input.sessionId };
  sessions.start("owner", candidate);
  for (let i = 0; i < 1000 && sessions.poll("owner", candidate.sessionId, 0).snapshot.state !== "closed"; i++) await delay(10);
  const failed = sessions.poll("owner", candidate.sessionId, 0);
  assert.equal(failed.snapshot.state, "closed"); assert.equal(failed.snapshot.reload!.status, "failed");
  assert.equal((await old.ready()).snapshot.generation.bounds!.traceLength, 2);
  assert.deepEqual(records(old.poll()), records(initial));
  assert.equal((await old.act({ kind: "next", count: 1 })).snapshot.generation.outcome, "instances");
  const staticRun = open(sessions, "alloy", 'A ?\n[ no A && some A ]\n'), staticEmpty = await staticRun.ready();
  assert.equal(staticEmpty.snapshot.generation.temporal, false); assert.equal(staticEmpty.snapshot.generation.bounds!.traceLength, undefined);
  assert.equal(staticEmpty.snapshot.generation.outcome, "infeasible-within-bounds");
});


for (const backend of ["alloy", "z3"] as const) {
  // [utest->req~temporal-controls~1]
  test(`${backend}: direct native REPL resets its active target on bounds changes, independently of retained display records`, async t => {
    const opened = await native.openSession(source('//# OPTIONS --tl=2\nfinal Anchor\nfinal Feature ?\nA ?\n[ initially no A ]\n[ X some A ]\n'), { backend, tool: "ide", scope: 1, limit: 1 });
    assert.ok(opened.session); const session = opened.session; t.after(() => session.terminate("cancelled"));
    const first = await session.started; assert.match(first.stdout, /"states"/);
    await session.command("tl 3");
    const lost = await session.command("fork 0");
    assert.doesNotMatch(lost.stdout, /"states"/);
    assert.match(lost.stdout, backend === "alloy" ? /No other trace has the states of the last trace/ : /No current bounded trace to fork/);
    // The native reset, rather than lack of model alternatives, caused that response.
    const next = await session.command("n"); assert.match(next.stdout, /"states"/);
    const fork = await session.command("fork 0"); assert.match(fork.stdout, /"states"/);
  });
}

// [utest->req~temporal-controls~1]
test("alloy: Fork at k == current.states extends a 1-state looping trace while keeping state 0", async t => {
  const sessions = new SolverSessions({ client: native }); t.after(() => sessions.close());
  const loopModel = '//# OPTIONS --tl=3\nMachine\n  xor mode\n    initial idle\n    active\n';
  const run = open(sessions, "alloy", loopModel);
  const first = await run.ready();
  const current = first.snapshot.generation.currentTrace!;
  assert.equal(current.states, 1, "Expected initial 1-state looping Alloy trace");
  assert.throws(() => sessions.action("owner", run.input.sessionId, crypto.randomUUID(), { kind: "fork", state: 2, ordinal: 1, boundsRevision: 0 }), /zero-based state/);
  const forked = await run.act({ kind: "fork", state: 1, ordinal: 1, boundsRevision: 0 });
  assert.equal(forked.snapshot.generation.outcome, "instances");
  const firstTrace = JSON.parse(records(first)[0]!.json), forkedTrace = JSON.parse(records(forked)[1]!.json);
  assert.deepEqual(forkedTrace.states[0], firstTrace.states[0], "Fork 1 must retain state 0 from the 1-state loop");
  assert.ok(forkedTrace.states.length >= 2, "Fork 1 should extend past the 1-state loop");
});
