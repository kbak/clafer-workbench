import { test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { ClaferToolchain, installationFromRoot } from "../server/toolchain.ts";
import { SolverSessions } from "../server/sessions.ts";
import type { SessionAction, ResolvedBackend } from "../src/sessions/contract.ts";
const root = process.env.CLAFER_TOOLCHAIN_ROOT; if (!root) throw new Error("Native toolchain required");
const native = new ClaferToolchain(installationFromRoot(root));
function open(sessions: SolverSessions, backend: ResolvedBackend, files: Record<string, string>, settings = {}) {
  const id = crypto.randomUUID();
  sessions.start("owner", { sessionId: id, requestId: crypto.randomUUID(), source: { documentId: "assertions", revision: 0, entry: "model.cfr", files }, settings: { backend, tool: "ide", scope: 1, limit: 1, ...settings } });
  const poll = () => sessions.poll("owner", id, 0);
  const ready = async () => {
    for (let i = 0; i < 1000; i++) { const p = poll(); if (p.snapshot.state === "ready") return p; if (p.snapshot.state === "closed") assert.fail(JSON.stringify(p)); await delay(10); }
    assert.fail(JSON.stringify(poll()));
  };
  return { id, poll, ready, async act(action: SessionAction, requestId = crypto.randomUUID()) { sessions.action("owner", id, requestId, action); return ready(); } };
}
const checks = (p: ReturnType<SolverSessions["poll"]>) => p.events.filter(e => e.kind === "assertions");

for (const backend of ["choco", "alloy", "z3"] as const) {
  // [utest->req~assertion-checks~1]
  test(`${backend}: imported and multiline assertions keep native line selection, witnesses, replay and enumeration independent`, async t => {
    const sessions = new SolverSessions({ client: native }); t.after(() => sessions.close());
    const run = open(sessions, backend, { "model.cfr": "//# OPTIONS --import=lib.cfr\nA ?\nassert [some A]\nassert [some A ||\n no A]\n", "lib.cfr": "B ?\n// library\nassert [some B]\n" });
    const first = await run.ready(), requestId = crypto.randomUUID();
    const all = await run.act({ kind: "check", line: null }, requestId), event = checks(all).at(-1)!;
    assert.equal(event.check.outcome, "complete"); assert.equal(event.check.feasibility, "feasible");
    assert.deepEqual(event.check.results.map(r => r.status), ["counterexample", "counterexample", "no-counterexample"]);
    assert.deepEqual(event.check.results.map(r => r.declaration.file), ["lib.cfr", "model.cfr", "model.cfr"]);
    assert.equal(event.records.length, 2); assert.equal(all.snapshot.generation.epochRecords, first.snapshot.generation.epochRecords);
    assert.equal(all.snapshot.generation.records, first.snapshot.generation.records + 2);
    assert.deepEqual(event.check.results.map(r => r.witnessOrdinal), [2, 3, null]);
    for (const record of event.records) assert.deepEqual(JSON.parse(record.json).elements, []);
    sessions.action("owner", run.id, requestId, { kind: "check", line: null });
    assert.equal(checks(run.poll()).length, 1);
    assert.throws(() => sessions.action("another-tab", run.id, crypto.randomUUID(), { kind: "check", line: null }), /belongs to this tab/);
    const selected = checks(await run.act({ kind: "check", line: 3 })).at(-1)!;
    assert.equal(selected.check.results.length, backend === "z3" ? 1 : 2); assert.equal(selected.check.outcome, "complete");
    const continuation = checks(await run.act({ kind: "check", line: 5 })).at(-1)!;
    assert.equal(continuation.check.outcome, backend === "z3" ? "no-assertions" : "complete");
    if (backend !== "z3") assert.equal(continuation.check.results[0]!.declaration.line, 4);
    const beforeNext = run.poll().snapshot.generation.records, next = await run.act({ kind: "next", count: 1 });
    assert.equal(next.snapshot.generation.records, beforeNext + 1); assert.equal(next.snapshot.generation.epochRecords, 2);
  });

  // [utest->req~assertion-checks~1]
  test(`${backend}: static vacuity, unknown feasibility after bounds changes and no assertions are distinct`, async t => {
    const sessions = new SolverSessions({ client: native }); t.after(() => sessions.close());
    const run = open(sessions, backend, { "model.cfr": "A\n[no A]\nassert [some A]\n" }); await run.ready();
    const first = checks(await run.act({ kind: "check", line: null })).at(-1)!;
    assert.equal(first.check.outcome, "complete"); assert.equal(first.check.feasibility, "infeasible");
    assert.equal(first.check.results[0]!.status, "no-counterexample");
    await run.act({ kind: "default-scope", value: 2 });
    const changed = checks(await run.act({ kind: "check", line: null })).at(-1)!;
    assert.equal(changed.check.feasibility, "unknown"); assert.equal(changed.check.boundsRevision, 1);
    assert.equal(first.check.boundsRevision, 0); assert.equal(first.check.bounds!.defaultScope, 1);
    const empty = open(sessions, backend, { "model.cfr": "B\n" }); await empty.ready();
    assert.equal(checks(await empty.act({ kind: "check", line: null })).at(-1)!.check.outcome, "no-assertions");
  });
}

for (const backend of ["alloy", "z3"] as const) {
  // [utest->req~assertion-checks~1]
  test(`${backend}: assertion witnesses leave the original temporal Fork target intact`, async t => {
    const sessions = new SolverSessions({ client: native }); t.after(() => sessions.close());
    const run = open(sessions, backend, { "model.cfr": "//# OPTIONS --tl=3\nMachine\n  xor mode\n    initial idle\n    active\n  [mode.idle --> mode.active]\nFlag ?\nassert [initially no Flag]\nassert [G some Machine]\n" });
    const first = await run.ready(), target = first.snapshot.generation.currentTrace!;
    const original = first.events.filter(e => e.kind === "solutions")[0]!.records[0]!;
    const after = await run.act({ kind: "check", line: null }), check = checks(after).at(-1)!;
    assert.equal(check.check.outcome, "complete"); assert.equal(check.records[0]!.kind, "trace");
    assert.deepEqual(after.snapshot.generation.currentTrace, target);
    assert.equal(check.check.bounds!.traceLength, 3); assert.equal(check.check.results[0]!.witnessOrdinal, 2);
    assert.throws(() => sessions.action("owner", run.id, crypto.randomUUID(), { kind: "fork", state: 1, ordinal: 2, boundsRevision: 0 }), /active trace/);
    const forked = await run.act({ kind: "fork", state: 1, ordinal: target.ordinal, boundsRevision: target.boundsRevision });
    const trace = forked.events.filter(e => e.kind === "solutions").at(-1)!.records[0]!;
    assert.deepEqual(JSON.parse(trace.json).states[0], JSON.parse(original.json).states[0]);
    assert.equal(forked.snapshot.generation.currentTrace!.ordinal, 3);
    await run.act({ kind: "trace-length", value: 1 });
    const vacuous = checks(await run.act({ kind: "check", line: null })).at(-1)!;
    assert.equal(vacuous.check.outcome, "complete"); assert.equal(vacuous.check.feasibility, "infeasible");
    assert.ok(vacuous.check.results.every(r => r.status === "no-counterexample"));
    assert.equal(vacuous.check.bounds!.traceLength, 1);
    await run.act({ kind: "trace-length", value: 2 });
    const restored = await run.act({ kind: "check", line: null });
    assert.equal(checks(restored).at(-1)!.check.feasibility, "feasible");
    assert.equal(restored.snapshot.generation.currentTrace, null, "An assertion witness cannot create a bounded Fork target");
    assert.equal(check.check.bounds!.traceLength, 3);
  });
}

// [utest->req~assertion-checks~1]
test("Z3 undefined assertions retain distinct matching witnesses", async t => {
  const sessions = new SolverSessions({ client: native }); t.after(() => sessions.close());
  const run = open(sessions, "z3", { "model.cfr": "x -> integer\n[x >= 0 && x <= 1]\nassert [x = 0]\nassert [x >= 0]\nassert [1 / 0 = 0]\n" }); await run.ready();
  const check = checks(await run.act({ kind: "check", line: null })).at(-1)!;
  assert.equal(check.check.outcome, "complete");
  assert.deepEqual(check.check.results.map(r => r.status), ["counterexample", "no-counterexample", "undefined"]);
  assert.deepEqual(check.check.results.map(r => r.witnessOrdinal), [2, null, 3]);
  assert.equal(JSON.parse(check.records[0]!.json).elements[0].value, 1);
});

// [utest->req~assertion-checks~1]
test("raw Alloy command predicates cannot make a bounded assertion check falsely vacuous", async t => {
  const sessions = new SolverSessions({ client: native }); t.after(() => sessions.close());
  const run = open(sessions, "alloy", { "model.cfr": "A\n[alloy|run { no univ } for 1|]\nassert [some A]\n" });
  const first = await run.ready(); assert.equal(first.snapshot.generation.outcome, "infeasible-within-bounds");
  assert.equal(first.snapshot.generation.declarations!.alloyEscapes, true);
  const checked = checks(await run.act({ kind: "check", line: null })).at(-1)!;
  assert.equal(checked.check.outcome, "complete"); assert.equal(checked.check.feasibility, "unknown");
});

// [utest->req~assertion-checks~1]
test("unknown witness identities fail correlation while earlier results and the native target remain available", async t => {
  const sessions = new SolverSessions({ client: { async openSession(...args) {
    const opened = await native.openSession(...args);
    if (opened.session) {
      const command = opened.session.command.bind(opened.session);
      opened.session.command = async line => { const reply = await command(line); return line === "check" ? { ...reply, stdout: reply.stdout.replace(/"declarationUid":"A"/g, '"declarationUid":"Unknown"').replace(/"uid":"A(?:\$[0-9]+)?"/g, '"uid":"Unknown$1"') } : reply; };
    }
    return opened;
  } } }); t.after(() => sessions.close());
  const run = open(sessions, "choco", { "model.cfr": "A\nassert [no A]\n" }), first = await run.ready();
  const after = await run.act({ kind: "check", line: null }), check = checks(after).at(-1)!;
  assert.equal(check.check.outcome, "protocol-error"); assert.equal(check.records.length, 0);
  assert.equal(check.check.results[0]!.witnessOrdinal, null); assert.equal(after.snapshot.generation.records, first.snapshot.generation.records);
  const config = open(sessions, "choco", { "model.cfr": "B\n" }, { tool: "configure" }); await config.ready();
  assert.throws(() => sessions.action("owner", config.id, crypto.randomUUID(), { kind: "check", line: null }), /loaded IDE/);
});
