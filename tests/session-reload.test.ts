import { test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import path from "node:path";
import { ClaferToolchain, installationFromRoot } from "../server/toolchain.ts";
import type { NativeSession } from "../server/native-session.ts";
import { SolverSessions } from "../server/sessions.ts";
import type { SessionStart } from "../server/sessions.ts";
import type { SessionAction } from "../src/sessions/contract.ts";
import { startService } from "../server/http.ts";
import { ImportCache } from "../server/import-cache.ts";
import { Workspace } from "../src/workspace/workspace.ts";
import { executeOperation } from "../src/workspace/operations.ts";
import { NativeClient } from "../src/client/native-client.ts";
import { SolverSessionClient } from "../src/client/solver-session.ts";

const root = process.env.CLAFER_TOOLCHAIN_ROOT;
if (!root) throw new Error("Reload checks require the pinned native toolchain");
const native = new ClaferToolchain(installationFromRoot(root));
const source = (text: string, revision = 0) => ({ documentId: "reload", revision, entry: "model.cfr", files: { "model.cfr": text } });
async function until(check: () => boolean | Promise<boolean>, detail: () => unknown) {
  const end = Date.now() + 20_000;
  do { if (await check()) return; await delay(10); } while (Date.now() < end);
  assert.fail(JSON.stringify(detail()));
}
function gate() { let release!: () => void; const promise = new Promise<void>(resolve => { release = resolve; }); return { promise, release }; }
function harness(sessions: SolverSessions, id: string) {
  const poll = () => sessions.poll("owner", id, 0);
  const ready = async () => { await until(() => poll().snapshot.state === "ready", () => poll().snapshot); return poll(); };
  return { poll, ready, async act(action: SessionAction) { sessions.action("owner", id, crypto.randomUUID(), action); return ready(); } };
}
for (const backend of ["choco", "alloy", "z3"] as const) {
  // [utest->req~session-reload~1]
  // [utest->req~configuration-batches~1]
  test(`${backend}: atomic replacement restores actual scopes and integers, records only post-restore results, and retires the old process`, async t => {
    const sessions = new SolverSessions({ client: native }); t.after(() => sessions.close());
    const first: SessionStart = { sessionId: crypto.randomUUID(), requestId: crypto.randomUUID(), source: source("Left\n  item *\nRight\nRemoved ?\n"),
      settings: { tool: "ide", backend, scope: 2, limit: 1, scopeStrategy: "simple" } };
    sessions.start("owner", first); const old = harness(sessions, first.sessionId);
    const initial = await old.ready();
    const oldUid = initial.snapshot.generation.declarations!.declarations.find(d => d.path.join("/") === "Left/item")!.uid;
    await old.act({ kind: "named-scope", uid: oldUid, value: 4 });
    if (backend !== "z3") await old.act({ kind: "max-int", value: 8 });
    const before = old.poll();
    const nextSource = source("Right\n  item *\nLeft\n  item *\n", 1), compiled = await native.compileAll(nextSource);
    const candidate: SessionStart = { ...first, sessionId: crypto.randomUUID(), requestId: crypto.randomUUID(), source: nextSource,
      settings: { ...first.settings, scope: 1, scopeStrategy: "none", limit: 2 }, imports: compiled.closure!, reloadFrom: first.sessionId };
    sessions.start("owner", candidate); sessions.start("owner", structuredClone(candidate));
    assert.equal(old.poll().snapshot.state, "reloading");
    assert.throws(() => sessions.action("owner", first.sessionId, crypto.randomUUID(), { kind: "next", count: 1 }), /busy/);
    const next = harness(sessions, candidate.sessionId), loaded = await next.ready();
    assert.equal(loaded.snapshot.reload!.status, "committed");
    assert.equal(loaded.snapshot.generation.requested.scope, 1); assert.equal(loaded.snapshot.generation.launch!.scope, 2);
    assert.equal(loaded.snapshot.generation.launch!.scopeStrategy, "none");
    const newUid = loaded.snapshot.generation.declarations!.declarations.find(d => d.path.join("/") === "Left/item")!.uid;
    assert.notEqual(newUid, oldUid); assert.equal(loaded.snapshot.generation.bounds!.named[newUid], 4);
    assert.deepEqual(loaded.snapshot.generation.bounds!.integers, before.snapshot.generation.bounds!.integers);
    assert.equal(loaded.snapshot.generation.records, 2);
    assert.deepEqual(loaded.snapshot.request.batch, { requested: 2, completed: 2 }, "provisional startup does not count towards the replacement batch");
    const solutions = loaded.events.filter(e => e.kind === "solutions");
    assert.equal(solutions.length, 2); assert.ok(solutions.every(e => e.bounds!.named[newUid] === 4));
    const restore = loaded.events.findIndex(e => e.kind === "output" && /Reloaded|Scopes loaded/.test(e.output.text));
    assert.ok(restore >= 0); assert.ok(loaded.events.indexOf(solutions[0]!) > restore, "startup results stay provisional");
    assert.ok(loaded.snapshot.reload!.report!.scopes.omitted.some(s => s.declaration?.path[0] === "Removed"));
    await until(() => old.poll().snapshot.state === "closed", () => old.poll().snapshot);
    assert.equal(old.poll().snapshot.exit!.code, 0);
    assert.equal(old.poll().events.at(-1)!.kind, "closed");
    assert.deepEqual(old.poll().events.filter(e => e.kind === "solutions"), before.events.filter(e => e.kind === "solutions"));
    assert.equal(sessions.start("owner", candidate).generation.records, 2, "retry cannot enumerate or replace twice");
    assert.throws(() => sessions.start("owner", { ...candidate, settings: { ...candidate.settings, limit: 3 } }), /different work/);
  });
}

// [utest->req~session-reload~1]
test("reload reservation finishes one in-flight search and skips the remaining old batch", async t => {
  const held = gate(); t.after(held.release); let searching = false; const commands: string[] = [];
  const sessions = new SolverSessions({ client: { async openSession(...args) {
    const opened = await native.openSession(...args);
    if (args[0].revision === 0 && opened.session) {
      const command = opened.session.command.bind(opened.session);
      opened.session.command = async text => { commands.push(text); if (text === "n") { searching = true; await held.promise; } return command(text); };
    }
    return opened;
  } } }); t.after(() => sessions.close());
  const first: SessionStart = { sessionId: crypto.randomUUID(), requestId: crypto.randomUUID(), source: source("A ?\nB ?\n"), settings: { tool: "configure", backend: "choco", scope: 1, limit: 1 } };
  sessions.start("owner", first); const old = harness(sessions, first.sessionId); await old.ready();
  const updated = source("A ?\nB ?\nC ?\n", 1), compiled = await native.compileAll(updated);
  sessions.action("owner", first.sessionId, crypto.randomUUID(), { kind: "next", count: 10 });
  await until(() => searching, () => old.poll().snapshot);
  const next = { ...first, sessionId: crypto.randomUUID(), requestId: crypto.randomUUID(), source: updated, imports: compiled.closure!, reloadFrom: first.sessionId };
  sessions.start("owner", next); assert.equal(old.poll().snapshot.generation.records, 1);
  held.release(); await harness(sessions, next.sessionId).ready();
  await until(() => old.poll().snapshot.state === "closed", () => old.poll().snapshot);
  assert.equal(commands.filter(c => c === "n").length, 1); assert.equal(commands.at(-1), "q");
  assert.equal(old.poll().snapshot.generation.records, 2); assert.equal(old.poll().snapshot.request.status, "stopped");
});

for (const control of ["cancel", "candidate-quit", "stop", "quit", "kill"] as const) {
  // [utest->req~session-reload~1]
  test(`${control} during allocated replacement preparation cannot promote or leak the candidate`, async t => {
    const held = gate(); t.after(held.release); let candidate: NativeSession | null = null;
    const sessions = new SolverSessions({ client: { async openSession(...args) {
      const opened = await native.openSession(...args);
      if (args[0].revision === 1) {
        candidate = opened.session; await held.promise;
      }
      return opened;
    } } }); t.after(() => sessions.close());
    const first: SessionStart = { sessionId: crypto.randomUUID(), requestId: crypto.randomUUID(), source: source("A ?\nB ?\n"), settings: { tool: "ide", backend: "choco", scope: 1, limit: 1 } };
    sessions.start("owner", first); const old = harness(sessions, first.sessionId); await old.ready();
    const updated = source("A ?\nB ?\nC ?\n", 1), compiled = await native.compileAll(updated);
    const next = { ...first, sessionId: crypto.randomUUID(), requestId: crypto.randomUUID(), source: updated, imports: compiled.closure!, reloadFrom: first.sessionId };
    sessions.start("owner", next); await until(() => candidate !== null, () => harness(sessions, next.sessionId).poll().snapshot);
    sessions.action("owner", (control === "cancel" || control === "candidate-quit") ? next.sessionId : first.sessionId, crypto.randomUUID(), { kind: control === "cancel" ? "stop" : control === "candidate-quit" ? "quit" : control });
    held.release(); const nextView = harness(sessions, next.sessionId);
    await until(() => nextView.poll().snapshot.state === "closed", () => nextView.poll().snapshot);
    assert.equal(nextView.poll().snapshot.reload!.status, "failed"); assert.equal(nextView.poll().snapshot.generation.records, 0);
    assert.equal(candidate!.alive, false);
    if (control === "cancel" || control === "candidate-quit" || control === "stop") {
      await old.ready(); const continued = await old.act({ kind: "next", count: 1 }); assert.equal(continued.snapshot.generation.records, 2);
    } else {
      await until(() => old.poll().snapshot.state === "closed", () => old.poll().snapshot);
      assert.equal(old.poll().snapshot.exit!.end, control === "quit" ? "exited" : "killed");
    }
  });
}

// [utest->req~session-reload~1]
test("failed preparation and invalid/capacity requests leave the original session usable", async t => {
  let rejectCandidate = true;
  const sessions = new SolverSessions({ maxActive: 2, maxRetained: 3, client: { async openSession(...args) {
    if (args[0].revision === 1 && rejectCandidate) throw new Error("Replacement import preparation failed");
    return native.openSession(...args);
  } } }); t.after(() => sessions.close());
  const first: SessionStart = { sessionId: crypto.randomUUID(), requestId: crypto.randomUUID(), source: source("A ?\nB ?\n"), settings: { tool: "ide", backend: "choco", scope: 1, limit: 1 } };
  sessions.start("owner", first); const old = harness(sessions, first.sessionId); await old.ready();
  const updated = source("A ?\nB ?\nC ?\n", 1), compiled = await native.compileAll(updated);
  const next = { ...first, sessionId: crypto.randomUUID(), requestId: crypto.randomUUID(), source: updated, imports: compiled.closure!, reloadFrom: first.sessionId };
  assert.throws(() => sessions.start("foreign", next), /No retained/);
  assert.throws(() => sessions.start("owner", { ...next, source: { ...updated, documentId: "another" } }), /another document/);
  assert.throws(() => sessions.start("owner", { ...next, settings: { ...next.settings, tool: "configure" } }), /another document/);
  assert.throws(() => sessions.start("owner", { ...next, reloadFrom: next.sessionId }), /itself/);
  sessions.start("owner", next); const pending = harness(sessions, next.sessionId);
  await until(() => pending.poll().snapshot.state === "closed", () => pending.poll().snapshot);
  assert.match(pending.poll().snapshot.reload!.message!, /preparation failed/);
  assert.equal((await old.act({ kind: "next", count: 1 })).snapshot.generation.records, 2);
  rejectCandidate = false;
  const other = { ...first, sessionId: crypto.randomUUID(), requestId: crypto.randomUUID() };
  sessions.start("owner", other); await harness(sessions, other.sessionId).ready();
  assert.throws(() => sessions.start("owner", { ...next, sessionId: crypto.randomUUID() }), /active solver-session limit/);
  assert.equal((await old.act({ kind: "next", count: 1 })).snapshot.generation.records, 3);
});

// [utest->req~session-reload~1]
// [utest->req~session-recovery~1]
test("lost reload acknowledgement replays the same accepted session even after import-cache loss", async t => {
  let starts = 0;
  const service = await startService({ assets: path.resolve("dist"), client: { compile: native.compile.bind(native), compileAll: native.compileAll.bind(native), solve: native.solve.bind(native),
    async openSession(...args) { starts++; return native.openSession(...args); } } }); t.after(() => service.close());
  const workspace = new Workspace({ title: "Draft", entry: "model.cfr", files: { "model.cfr": "A ?\nB ?\n" } });
  const original = workspace.begin("session"), old = new SolverSessionClient(service.origin, workspace, original); t.after(() => old.dispose());
  const view = (id: string) => workspace.document(original.ticket)!.runs.find(run => run.ticket.operationId === id)!;
  await old.start(); await until(() => view(original.ticket.operationId).session?.snapshot?.state === "ready", () => view(original.ticket.operationId));
  workspace.editFile("model.cfr", "A ?\nB ?\nC ?\n"); const compile = workspace.begin("compile-all");
  await executeOperation(workspace, new NativeClient(service.origin, workspace.sessionId), compile);
  const operation = workspace.beginReload(compile.ticket)!; assert.ok(operation);
  const next = new SolverSessionClient(service.origin, workspace, operation); t.after(() => next.dispose());
  const actualFetch = globalThis.fetch, actualGet = ImportCache.prototype.get;
  let lost = false;
  globalThis.fetch = async (url, options) => {
    const response = await actualFetch(url, options);
    if (!lost && String(url).endsWith("/start")) { lost = true; assert.equal(response.status, 202); await response.text(); throw new Error("Lost reload acknowledgement"); }
    return response;
  };
  try { await next.start(); } finally { globalThis.fetch = actualFetch; }
  assert.equal(view(operation.ticket.operationId).session!.connection, "disconnected");
  assert.equal(workspace.document()!.activeSessionId, original.ticket.operationId);
  ImportCache.prototype.get = () => undefined;
  try { await next.reconnect(); } finally { ImportCache.prototype.get = actualGet; }
  await until(() => workspace.document()!.activeSessionId === operation.ticket.operationId, () => view(operation.ticket.operationId));
  assert.equal(starts, 2); assert.equal(view(operation.ticket.operationId).session!.records.length, 1);
  await old.refresh(); await until(() => view(original.ticket.operationId).status === "finished", () => view(original.ticket.operationId));
  assert.equal(view(original.ticket.operationId).session!.records.length, 1);
});

// [utest->req~session-reload~1]
test("a native restoration error rolls back, while a ready bounded-UNSAT replacement is a valid load", async t => {
  for (const backend of ["choco", "z3"] as const) {
    const sessions = new SolverSessions({ client: native }); t.after(() => sessions.close());
    const first: SessionStart = { sessionId: crypto.randomUUID(), requestId: crypto.randomUUID(), source: source("A *\n"), settings: { tool: "ide", backend, scope: 3, limit: 1 } };
    sessions.start("owner", first); const old = harness(sessions, first.sessionId); await old.ready();
    await old.act({ kind: "named-scope", uid: "A", value: 0 });
    const updated = source("A 2\n", 1), compiled = await native.compileAll(updated);
    const next = { ...first, sessionId: crypto.randomUUID(), requestId: crypto.randomUUID(), source: updated, imports: compiled.closure!, reloadFrom: first.sessionId };
    sessions.start("owner", next); const candidate = harness(sessions, next.sessionId);
    if (backend === "choco") {
      await until(() => candidate.poll().snapshot.state === "closed", () => candidate.poll().snapshot);
      assert.equal(candidate.poll().snapshot.reload!.status, "failed"); assert.equal(candidate.poll().snapshot.generation.records, 0);
      assert.match(candidate.poll().snapshot.reload!.message!, /restoration failed/);
      assert.equal((await old.act({ kind: "next", count: 1 })).snapshot.generation.outcome, "instances");
    } else {
      const loaded = await candidate.ready(); assert.equal(loaded.snapshot.reload!.status, "committed");
      assert.equal(loaded.snapshot.generation.records, 0); assert.equal(loaded.snapshot.generation.outcome, "infeasible-within-bounds");
    }
  }
});

// [utest->req~session-reload~1]
test("source replacement relinquishes both the loaded process and its pending candidate", async t => {
  const held = gate(); t.after(held.release); const processes: NativeSession[] = []; let preparing = false;
  const service = await startService({ assets: path.resolve("dist"), client: { compile: native.compile.bind(native), compileAll: native.compileAll.bind(native), solve: native.solve.bind(native),
    async openSession(...args) {
      const opened = await native.openSession(...args); if (opened.session) processes.push(opened.session);
      if (args[0].revision === 1) { preparing = true; await held.promise; }
      return opened;
    },
  } }); t.after(() => service.close());
  const workspace = new Workspace({ title: "Draft", entry: "model.cfr", files: { "model.cfr": "A ?\nB ?\n" } });
  const original = workspace.begin("session"), old = new SolverSessionClient(service.origin, workspace, original); t.after(() => old.dispose());
  await old.start(); await until(() => workspace.document()!.runs[0]!.session?.snapshot?.state === "ready", () => workspace.document()!.runs[0]!.session);
  workspace.editFile("model.cfr", "A ?\nB ?\nC ?\n"); const compile = workspace.begin("compile-all");
  await executeOperation(workspace, new NativeClient(service.origin, workspace.sessionId), compile);
  const operation = workspace.beginReload(compile.ticket)!;
  const next = new SolverSessionClient(service.origin, workspace, operation); t.after(() => next.dispose());
  await next.start(); await until(() => preparing, () => processes.length);
  const proposal = workspace.proposeOpen({ title: "Replacement", entry: "model.cfr", files: { "model.cfr": "Replacement\n" } });
  assert.equal(workspace.open(proposal.id, true), "opened"); held.release();
  await until(() => processes.length === 2 && processes.every(process => !process.alive), () => processes.map(process => process.alive));
  await Promise.all(processes.map(process => process.closed));
  assert.equal(workspace.document()!.source.files["model.cfr"], "Replacement\n"); assert.deepEqual(workspace.document()!.runs, []);
});
