import { test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { ClaferToolchain, installationFromRoot } from "../server/toolchain.ts";
import { SolverSessions } from "../server/sessions.ts";
import type { SessionAction } from "../src/sessions/contract.ts";
const root = process.env.CLAFER_TOOLCHAIN_ROOT; if (!root) throw new Error("Native toolchain required");
const native = new ClaferToolchain(installationFromRoot(root));
const reports = (p: ReturnType<SolverSessions["poll"]>) => p.events.filter(e => e.kind === "model-report");
function open(sessions: SolverSessions, text: string, settings = {}, files = {}) {
  const id = crypto.randomUUID(); sessions.start("owner", { sessionId: id, requestId: crypto.randomUUID(), source: { documentId: "model", revision: 2, entry: "model.cfr", files: { "model.cfr": text, ...files } }, settings: { backend: "alloy", tool: "ide", scope: 1, limit: 1, ...settings } });
  const poll = () => sessions.poll("owner", id, 0);
  const wait = async (state = "ready") => { for (let i = 0; i < 1000; i++) { const p = poll(); if (p.snapshot.state === state) return p; if (p.snapshot.state === "closed") assert.fail(JSON.stringify(p)); await delay(10); } assert.fail(JSON.stringify(poll())); };
  return { id, poll, wait, async act(action: SessionAction, requestId = crypto.randomUUID()) { sessions.action("owner", id, requestId, action); return wait(); } };
}

// [utest->req~runtime-model~1]
test("native reports preserve imported lines and current scopes without advancing enumeration, and replay stays exact", async t => {
  const sessions = new SolverSessions({ client: native }); t.after(() => sessions.close());
  const run = open(sessions, "//# OPTIONS --import=lib.cfr\nA ?\n", {}, { "lib.cfr": "abstract Base\n" });
  const before = await run.wait(), requestId = crypto.randomUUID();
  const first = await run.act({ kind: "clafer-model" }, requestId), report = reports(first)[0]!.report;
  assert.equal(report.outcome, "complete"); assert.equal(report.boundsRevision, 0);
  assert.match(report.stdout, /--- lib\.cfr\n1\. \| abstract Base/); assert.match(report.stdout, /--- model\.cfr\n2\. \| A \?/);
  assert.deepEqual(first.snapshot.generation, before.snapshot.generation);
  assert.ok(first.events.filter(e => e.kind === "output").map(e => e.output.text).join("").includes(report.stdout.trimEnd()));
  sessions.action("owner", run.id, requestId, { kind: "clafer-model" }); assert.equal(reports(run.poll()).length, 1);
  assert.throws(() => sessions.action("foreign", run.id, crypto.randomUUID(), { kind: "clafer-model" }), /belongs to this tab/);
  const second = await run.act({ kind: "next", count: 1 }); assert.equal(second.snapshot.generation.records, before.snapshot.generation.records + 1, "Report inspection must not consume the other native instance");
  assert.equal((await run.act({ kind: "next", count: 1 })).snapshot.generation.outcome, "exhausted");
  await run.act({ kind: "named-scope", uid: "A", value: 2 }); await run.act({ kind: "max-int", value: 8 });
  const after = reports(await run.act({ kind: "clafer-model" }))[1]!.report;
  assert.equal(after.boundsRevision, 2); assert.equal(after.bounds!.named.A, 2); assert.match(after.stdout, /A \? +\| +scope = 2/); assert.match(after.stdout, /Integer range = -16\.\.15 \(bitwidth = 5\)/);
  assert.equal(report.bounds!.named.A, 1); assert.match(report.stdout, /Integer range = -8\.\.7/);
  const next = await run.act({ kind: "next", count: 1 }); assert.equal(next.snapshot.generation.records, second.snapshot.generation.records + 1);
});

// [utest->req~runtime-model~1]
test("native unsat markings are retained, unsupported backends/tools reject inspection, and Auto resolves capability", async t => {
  const sessions = new SolverSessions({ client: native }); t.after(() => sessions.close());
  const infeasible = open(sessions, "A\n[no A]\n"); await infeasible.wait();
  const report = reports(await infeasible.act({ kind: "clafer-model" }))[0]!.report;
  assert.equal(report.outcome, "complete"); assert.match(report.stdout, /2\. > \[no A\] +<UnSAT/);
  for (const settings of [{ backend: "choco" }, { backend: "z3" }, { tool: "configure", backend: "choco" }]) {
    const run = open(sessions, "B ?\n", settings); await run.wait();
    assert.throws(() => sessions.action("owner", run.id, crypto.randomUUID(), { kind: "clafer-model" }), /loaded Alloy IDE or Configure/);
  }
  const configAlloy = open(sessions, "B ?\n[G some B]\n", { tool: "configure", backend: "alloy" }); await configAlloy.wait();
  const configReport = reports(await configAlloy.act({ kind: "clafer-model" }))[0]!.report;
  assert.equal(configReport.outcome, "complete");
  assert.match(configReport.stdout, /B \?/);
  const auto = open(sessions, "//# OPTIONS --tl=2\nA ?\n[initially no A]\n[X some A]\nFlag ?\n", { backend: "auto" });
  const before = await auto.wait(); assert.equal(before.snapshot.generation.backend, "alloy");
  const after = await auto.act({ kind: "clafer-model" }); assert.deepEqual(after.snapshot.generation, before.snapshot.generation);
  assert.equal(reports(after)[0]!.report.bounds!.traceLength, 2);
  const target = after.snapshot.generation.currentTrace!;
  const fork = await auto.act({ kind: "fork", state: 1, ordinal: target.ordinal, boundsRevision: target.boundsRevision });
  assert.equal(fork.snapshot.generation.outcome, "instances");
  const priorTrace = before.events.filter(e => e.kind === "solutions")[0]!.records[0]!;
  const nextTrace = fork.events.filter(e => e.kind === "solutions").at(-1)!.records[0]!;
  assert.deepEqual(JSON.parse(nextTrace.json).states[0], JSON.parse(priorTrace.json).states[0]);
});

// [utest->req~runtime-model~1]
test("Quit waits for an occupied model-inspection slot and retains its completed native report", async t => {
  let release!: () => void, captured!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; }), entered = new Promise<void>(resolve => { captured = resolve; });
  const commands: string[] = [];
  const sessions = new SolverSessions({ client: { async openSession(...args) {
    const opened = await native.openSession(...args); if (opened.session) {
      const command = opened.session.command.bind(opened.session);
      opened.session.command = async line => { commands.push(line); const result = await command(line); if (line === "claferModel") { captured(); await gate; } return result; };
    } return opened;
  } } }); t.after(async () => { release(); await sessions.close(); });
  const run = open(sessions, "A ?\n"); const before = await run.wait();
  sessions.action("owner", run.id, crypto.randomUUID(), { kind: "clafer-model" }); await entered;
  assert.throws(() => sessions.action("owner", run.id, crypto.randomUUID(), { kind: "next", count: 1 }), /busy/);
  assert.throws(() => sessions.action("owner", run.id, crypto.randomUUID(), { kind: "stop" }), /No batch/);
  sessions.action("owner", run.id, crypto.randomUUID(), { kind: "quit" });
  assert.equal(run.poll().snapshot.state, "closing"); assert.equal(commands.includes("q"), false); release();
  const closed = await run.wait("closed");
  assert.equal(reports(closed)[0]!.report.outcome, "complete"); assert.equal(commands.at(-1), "q");
  assert.equal(closed.snapshot.generation.records, before.snapshot.generation.records);
});
