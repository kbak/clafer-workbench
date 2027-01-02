import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { ClaferToolchain, installationFromRoot } from "../server/toolchain.ts";
import { SolverSessions } from "../server/sessions.ts";
import { startService } from "../server/http.ts";
import { Workspace } from "../src/workspace/workspace.ts";
import { SolverSessionClient } from "../src/client/solver-session.ts";
import type { SessionAction } from "../src/sessions/contract.ts";

const root = process.env.CLAFER_TOOLCHAIN_ROOT;
if (!root) throw new Error("Persistent session checks require the pinned native toolchain");
const client = new ClaferToolchain(installationFromRoot(root));
async function until(check: () => boolean | Promise<boolean>, detail: () => unknown = () => "timeout") {
  for (let i = 0; i < 1000; i++) { if (await check()) return; await delay(20); }
  assert.fail(JSON.stringify(detail()));
}
for (const backend of ["choco", "alloy", "z3"] as const) {
  // [utest->req~session-controls~1]
  test(`${backend}: actual scopes, integer readback, bounds revisions and retained enumeration`, async t => {
    const sessions = new SolverSessions({ client }); t.after(() => sessions.close());
    const id = crypto.randomUUID(), owner = crypto.randomUUID();
    sessions.start(owner, { sessionId: id, requestId: crypto.randomUUID(), source: { documentId: "model", revision: 3, entry: "model.cfr", files: { "model.cfr": "A ?\n" } },
      settings: { backend, tool: "ide", scope: 1, limit: 1, scopeStrategy: "none" } });
    const poll = () => sessions.poll(owner, id, 0);
    const ready = async () => { await until(() => poll().snapshot.state === "ready", () => poll().snapshot); return poll(); };
    const act = async (action: SessionAction) => { sessions.action(owner, id, crypto.randomUUID(), action); return ready(); };
    const initial = await ready();
    assert.equal(initial.snapshot.generation.backend, backend);
    assert.equal(initial.snapshot.generation.bounds!.defaultScope, 1);
    assert.equal(initial.snapshot.generation.bounds!.named.A, 1);
    assert.equal(initial.snapshot.generation.records, 1);
    const original = initial.events.find(event => event.kind === "solutions")!;
    assert.equal(original.kind, "solutions");
    const exhausted = await act({ kind: "next", count: 4 });
    assert.equal(exhausted.snapshot.generation.outcome, "exhausted"); assert.equal(exhausted.snapshot.generation.records, 2);
    const zero = await act({ kind: "named-scope", uid: "A", value: 0 });
    assert.equal(zero.snapshot.generation.bounds!.named.A, 0); assert.equal(zero.snapshot.generation.boundsRevision, 1);
    const empty = await act({ kind: "next", count: 1 });
    const last = empty.events.filter(event => event.kind === "solutions").at(-1)!;
    assert.equal(last.records[0]!.json, '{"formatVersion":2,"elements":[]}'); assert.equal(last.bounds!.named.A, 0);
    assert.deepEqual(empty.events.find(event => event.kind === "solutions"), original, "old results keep their original bounds");
    await act({ kind: "increment-scope", uid: "A", delta: 1 });
    const global = await act({ kind: "default-scope", value: backend === "choco" ? 2 : 0 });
    assert.equal(global.snapshot.generation.bounds!.defaultScope, backend === "choco" ? 2 : backend === "alloy" ? 1 : 0);
    if (backend === "z3") {
      assert.equal(global.snapshot.generation.bounds!.named.A, 1, "global zero must not be mislabeled as zero named scope");
      assert.throws(() => sessions.action(owner, id, crypto.randomUUID(), { kind: "max-int", value: 8 }), /no integer-bound/);
    } else {
      const integer = await act({ kind: "max-int", value: 8 });
      assert.deepEqual(integer.snapshot.generation.bounds!.integers, backend === "alloy" ? { min: -16, max: 15, bitwidth: 5 } : { min: null, max: 8, bitwidth: null });
    }
    sessions.action(owner, id, crypto.randomUUID(), { kind: "quit" });
    await until(() => poll().snapshot.state === "closed");
    assert.equal(poll().snapshot.exit!.code, 0);
    assert.throws(() => sessions.action(owner, id, crypto.randomUUID(), { kind: "next", count: 1 }), /closed/);
  });
}

// [utest->req~session-recovery~1]
// [utest->req~session-dock~1]
test("HTTP ownership, lost acknowledgements and reconnect retain exact cursor/source without repeating Next", async t => {
  const service = await startService({ client, assets: path.resolve("dist") }); t.after(() => service.close());
  const workspace = new Workspace({ title: "Draft", entry: "model.cfr", files: { "model.cfr": "//# OPTIONS --import=base.cfr\nA ?\nB ?\n", "base.cfr": "abstract Shared\n" } });
  workspace.setSettings({ tool: "ide", backend: "choco", scope: 1, limit: 1 });
  const operation = workspace.begin("session"), remote = new SolverSessionClient(service.origin, workspace, operation);
  t.after(() => remote.dispose());
  const view = () => workspace.document()!.runs[0]!.session!;
  await remote.start(); await until(() => view().snapshot?.state === "ready", view);
  assert.equal(view().records.length, 1);
  assert.equal(workspace.document()!.runs[0]!.imports!.files.find(file => file.id === "base.cfr")!.text, "abstract Shared\n");
  const headers = { "Content-Type": "application/json", "X-Workbench-Session": workspace.sessionId };
  const hello = await fetch(`${service.origin}/api/session/hello`, { method: "POST", headers, body: "{}" }).then(r => r.json());
  const foreign = await fetch(`${service.origin}/api/session/poll`, { method: "POST", headers: { ...headers, "X-Workbench-Session": crypto.randomUUID() },
    body: JSON.stringify({ serviceId: hello.serviceId, sessionId: operation.ticket.operationId, after: 0 }) });
  assert.equal(foreign.status, 404);
  const wrongEpoch = await fetch(`${service.origin}/api/session/action`, { method: "POST", headers,
    body: JSON.stringify({ serviceId: crypto.randomUUID(), sessionId: operation.ticket.operationId, requestId: crypto.randomUUID(), action: { kind: "next", count: 1 } }) });
  assert.equal(wrongEpoch.status, 409);
  const nativeFetch = globalThis.fetch;
  let lost = false;
  globalThis.fetch = async (url, options) => {
    const response = await nativeFetch(url, options);
    if (!lost && String(url).endsWith("/action")) { lost = true; await response.text(); throw new Error("Disconnected after native acceptance"); }
    return response;
  };
  try { await assert.rejects(remote.action({ kind: "next", count: 1 }), /Disconnected/); }
  finally { globalThis.fetch = nativeFetch; }
  assert.equal(view().connection, "disconnected"); assert.equal(view().records.length, 1);
  await remote.reconnect(); await until(() => view().snapshot?.state === "ready", view);
  assert.equal(view().records.length, 2, "retry acknowledges the original Next without performing another one");
  const output = workspace.document()!.runs[0]!.output;
  assert.equal(new Set(output.map(e => e.sequence)).size, output.length);
  assert.equal(view().snapshot!.generation.documentId, operation.source.documentId);
  assert.equal(view().snapshot!.generation.revision, operation.source.revision);
  await remote.action({ kind: "quit" }); await until(() => view().snapshot?.state === "closed", view);
  assert.equal(workspace.document()!.runs[0]!.status, "finished"); assert.equal(view().records.length, 2);
});

// [utest->req~session-recovery~1]
test("a restarted service never receives retried work from the previous service epoch", async t => {
  const service = await startService({ client, assets: path.resolve("dist") });
  const workspace = new Workspace({ title: "Model", entry: "model.cfr", files: { "model.cfr": "A ?\n" } });
  const operation = workspace.begin("session"), remote = new SolverSessionClient(service.origin, workspace, operation);
  t.after(() => remote.dispose());
  const view = () => workspace.document()!.runs[0]!.session!;
  await remote.start(); await until(() => view().snapshot?.state === "ready", view);
  await service.close();
  await remote.refresh(); assert.equal(view().connection, "disconnected");
  let starts = 0;
  const replacement = await startService({ client: { compile: client.compile.bind(client), solve: client.solve.bind(client),
    openSession: async (...args) => { starts++; return client.openSession(...args); } }, assets: path.resolve("dist"), port: Number(new URL(service.origin).port) });
  t.after(() => replacement.close());
  await remote.reconnect();
  assert.equal(view().connection, "lost"); assert.match(view().message!, /restarted/);
  assert.equal(view().records.length, 1); assert.equal(starts, 0);
  assert.equal(workspace.document()!.runs[0]!.status, "failed");
});

// [utest->req~session-dock~1]
// [utest->req~session-recovery~1]
test("replacing source during a delayed start acknowledgement closes that captured process", async t => {
  const service = await startService({ client, assets: path.resolve("dist") }); t.after(() => service.close());
  const workspace = new Workspace({ title: "Model", entry: "model.cfr", files: { "model.cfr": "A ?\n" } });
  const operation = workspace.begin("session"), remote = new SolverSessionClient(service.origin, workspace, operation);
  const nativeFetch = globalThis.fetch;
  let accepted = false, release!: () => void, serviceId: string | undefined;
  const held = new Promise<void>(resolve => { release = resolve; });
  globalThis.fetch = async (url, options) => {
    const response = await nativeFetch(url, options);
    if (String(url).endsWith("/start")) { serviceId = JSON.parse(String(options!.body)).serviceId; accepted = true; await held; }
    return response;
  };
  try {
    const starting = remote.start(); await until(() => accepted);
    const proposal = workspace.proposeOpen({ title: "Replacement", entry: "model.cfr", files: { "model.cfr": "B\n" } });
    workspace.open(proposal.id, true); release(); await starting;
    await until(async () => {
      const response = await nativeFetch(`${service.origin}/api/session/poll`, { method: "POST", headers: { "Content-Type": "application/json", "X-Workbench-Session": workspace.sessionId },
        body: JSON.stringify({ serviceId, sessionId: operation.ticket.operationId, after: 0 }) });
      return (await response.json()).snapshot.state === "closed";
    });
    assert.equal(workspace.document()!.runs.length, 0); assert.equal(workspace.document()!.source.files["model.cfr"], "B\n");
  } finally { release(); globalThis.fetch = nativeFetch; await remote.dispose(); }
});
