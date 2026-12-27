import { test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { ClaferToolchain, installationFromRoot } from "../server/toolchain.ts";
import { SolverSessions } from "../server/sessions.ts";
import type { SessionStart } from "../server/sessions.ts";
import type { Backend, SourceDocument } from "../src/toolchain/contract.ts";

const root = process.env.CLAFER_TOOLCHAIN_ROOT;
if (!root) throw new Error("Configuration checks require the pinned native toolchain");
const native = new ClaferToolchain(installationFromRoot(root));
const source = (text: string): SourceDocument => ({ documentId: "configure", revision: 3, entry: "model.cfr", files: { "model.cfr": text } });
const records = (p: ReturnType<SolverSessions["poll"]>) => p.events.flatMap(e => e.kind === "solutions" ? e.records : []);
function start(sessions: SolverSessions, backend: Backend, model: SourceDocument, limit = 1) {
  const input: SessionStart = { sessionId: crypto.randomUUID(), requestId: crypto.randomUUID(), source: model,
    settings: { backend, tool: "configure", scope: 1, scopeStrategy: "none", limit } };
  sessions.start("owner", input);
  const poll = () => sessions.poll("owner", input.sessionId, 0);
  const ready = async () => {
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) {
      const p = poll(); if (p.snapshot.state === "ready") return p;
      if (p.snapshot.state === "closed") assert.fail(JSON.stringify(p)); await delay(10);
    }
    assert.fail(JSON.stringify(poll()));
  };
  return { input, poll, ready };
}
for (const backend of ["choco", "alloy", "z3", "auto"] as const) {
  // [utest->req~configuration-batches~1]
  test(`${backend}: static configuration appends partial batches with request-local counts and exact replay`, async t => {
    const sessions = new SolverSessions({ client: native }); t.after(() => sessions.close());
    const model = { ...source("//# OPTIONS --import=base.cfr\nDevice : Base\n"), files: {
      "model.cfr": "//# OPTIONS --import=base.cfr\nDevice : Base\n", "base.cfr": "abstract Base\n  feature ?\n" } };
    const run = start(sessions, backend, model), first = await run.ready();
    assert.equal(first.snapshot.generation.temporal, false); assert.equal(first.snapshot.generation.bounds!.traceLength, undefined);
    assert.equal(first.snapshot.generation.bounds!.defaultScope, 1); assert.equal(first.snapshot.generation.outcome, "instances");
    assert.deepEqual(first.snapshot.request.batch, { requested: 1, completed: 1 });
    assert.equal(records(first).length, 1); assert.equal(records(first)[0]!.kind, "instance");
    assert.ok(first.events.some(e => e.kind === "imports" && e.closure.files.some(f => f.id === "base.cfr")));
    const requestId = crypto.randomUUID(); sessions.action("owner", run.input.sessionId, requestId, { kind: "next", count: 10 });
    sessions.action("owner", run.input.sessionId, requestId, { kind: "next", count: 10 });
    const second = await run.ready();
    assert.deepEqual(second.snapshot.request.batch, { requested: 10, completed: 1 });
    assert.equal(second.snapshot.generation.outcome, "exhausted"); assert.equal(records(second).length, 2);
    assert.deepEqual(records(second)[0], records(first)[0]);
    const cursor = second.cursor;
    assert.equal(sessions.action("owner", run.input.sessionId, requestId, { kind: "next", count: 10 }).cursor, cursor);
    sessions.action("owner", run.input.sessionId, crypto.randomUUID(), { kind: "next", count: 10 });
    const empty = await run.ready(); assert.deepEqual(empty.snapshot.request.batch, { requested: 10, completed: 0 });
    assert.equal(empty.snapshot.generation.outcome, "exhausted"); assert.deepEqual(records(empty), records(second));
    const finite = await native.solve(model, { backend, tool: "configure", scope: 1, scopeStrategy: "none", limit: 10 });
    assert.equal(finite.outcome.kind, "exhausted", JSON.stringify(finite)); assert.equal(finite.records.length, 2);
    assert.ok(finite.records.every(r => r.kind === "instance"));
    assert.deepEqual(new Set(finite.records.map(r => r.json)), new Set(records(second).map(r => r.json)));
  });
}
for (const backend of ["alloy", "auto"] as const) {
  // [utest->req~configuration-batches~1]
  test(`${backend}: final-only native Alloy reductions stay static in both finite and persistent configuration`, async t => {
    const sessions = new SolverSessions({ client: native }); t.after(() => sessions.close());
    const model = source("final Feature\n[ G some Feature ]\n");
    const run = start(sessions, backend, model, 3), loaded = await run.ready();
    assert.equal(loaded.snapshot.generation.backend, "alloy"); assert.equal(loaded.snapshot.generation.declarations!.temporal, true);
    assert.equal(loaded.snapshot.generation.declarations!.alloyTemporal, false); assert.equal(loaded.snapshot.generation.temporal, false);
    assert.equal(loaded.snapshot.generation.bounds!.traceLength, undefined); assert.equal(records(loaded).length, 1);
    assert.ok(records(loaded).every(r => r.kind === "instance")); assert.equal(loaded.snapshot.generation.outcome, "exhausted");
    const finite = await native.solve(model, { backend, tool: "configure", scope: 1, limit: 3 });
    assert.equal(finite.outcome.kind, "exhausted", JSON.stringify(finite)); assert.equal(finite.records.length, 1);
    assert.ok(finite.records.every(r => r.kind === "instance"));
  });
}
// [utest->req~configuration-batches~1]
test("temporal configuration overrides imported trace options with length one and keeps bounded infeasibility separate", async t => {
  const sessions = new SolverSessions({ client: native }); t.after(() => sessions.close());
  const feasible = { ...source(""), files: { "model.cfr": "//# OPTIONS --import=base.cfr\ninitial Anchor\nfinal Feature ?\n", "base.cfr": "//# OPTIONS --tl=4\n" } };
  const run = start(sessions, "alloy", feasible, 10), loaded = await run.ready();
  assert.equal(loaded.snapshot.generation.bounds!.traceLength, 1); assert.equal(loaded.snapshot.generation.temporal, true);
  assert.deepEqual(loaded.snapshot.request.batch, { requested: 10, completed: 2 });
  assert.equal(loaded.snapshot.generation.outcome, "exhausted");
  for (const r of records(loaded)) { assert.equal(r.kind, "trace"); const trace = JSON.parse(r.json); assert.equal(trace.states.length, 1); assert.equal(trace.loop, 0); }
  const requiresTransition = source("Machine\n  xor mode\n    initial idle\n    active\n  [ mode.idle --> mode.active ]\n");
  const impossible = start(sessions, "alloy", requiresTransition, 10), empty = await impossible.ready();
  assert.deepEqual(empty.snapshot.request.batch, { requested: 10, completed: 0 }); assert.equal(records(empty).length, 0);
  assert.equal(empty.snapshot.generation.bounds!.traceLength, 1); assert.equal(empty.snapshot.generation.outcome, "infeasible-within-bounds");
  const longer = await native.solve(requiresTransition, { backend: "alloy", tool: "ide", scope: 1, traceLength: 3, limit: 1 });
  assert.equal(longer.outcome.kind, "limited", JSON.stringify(longer)); assert.ok(JSON.parse(longer.records[0]!.json).states.length > 1);
  assert.equal(impossible.poll().snapshot.generation.records, 0, "a separate longer trace never becomes a length-one configuration");
});

// [utest->req~configuration-batches~1]
test("Configure avoids spurious --tl on dynamic Alloy escapes, static Z3 traceLength, broken Auto models and unsat Alloy escapes", async t => {
  const sessions = new SolverSessions({ client: native }); t.after(() => sessions.close());
  const escapeDynamic = source("Feature ?\n[alloy| var sig S {} |]\n");
  const dynRun = start(sessions, "alloy", escapeDynamic, 2), dyn = await dynRun.ready();
  assert.equal(dyn.snapshot.generation.backend, "alloy"); assert.equal(dyn.snapshot.generation.declarations!.temporal, false);
  assert.equal(dyn.snapshot.generation.declarations!.alloyTemporal, true); assert.equal(dyn.snapshot.generation.bounds!.traceLength, null);
  const unsatEscape = source("Feature ?\n[alloy| fact { no univ } |]\n");
  const unsatRun = start(sessions, "alloy", unsatEscape, 5), unsat = await unsatRun.ready();
  assert.equal(unsat.snapshot.generation.outcome, "infeasible-within-bounds"); assert.equal(records(unsat).length, 0);
  const z3Input: SessionStart = { sessionId: crypto.randomUUID(), requestId: crypto.randomUUID(), source: source("Feature ?\n"),
    settings: { backend: "z3", tool: "configure", scope: 1, scopeStrategy: "none", limit: 2, traceLength: 1 } };
  sessions.start("owner", z3Input);
  const deadline = Date.now() + 30_000;
  let z3Poll = sessions.poll("owner", z3Input.sessionId, 0);
  while (z3Poll.snapshot.state !== "ready" && Date.now() < deadline) {
    assert.notEqual(z3Poll.snapshot.state, "closed", JSON.stringify(z3Poll)); await delay(10);
    z3Poll = sessions.poll("owner", z3Input.sessionId, 0);
  }
  assert.equal(z3Poll.snapshot.state, "ready"); assert.equal(z3Poll.snapshot.generation.temporal, false);
  assert.equal(z3Poll.snapshot.generation.bounds!.traceLength, undefined); assert.ok(records(z3Poll).every(r => r.kind === "instance"));
  const broken = await native.solve(source("Device\n  [ unknownVar ]\n"), { backend: "auto", tool: "configure", scope: 1, limit: 10 });
  assert.equal(broken.outcome.kind, "tool-error"); assert.doesNotMatch(broken.process.stderr, /--tl requires/);
  assert.match(broken.process.stderr + broken.process.stdout, /unknownVar/i);
});
