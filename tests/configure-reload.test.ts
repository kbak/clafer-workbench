import path from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { ClaferToolchain, installationFromRoot } from "../server/toolchain.ts";
import { startService } from "../server/http.ts";
import type { SessionPoll } from "../src/sessions/contract.ts";
import { ResultDataset } from "../src/results/store.ts";

const root = process.env.CLAFER_TOOLCHAIN_ROOT;
if (!root) throw new Error("Configure reload requires the pinned native toolchain");
const native = new ClaferToolchain(installationFromRoot(root));
for (const [backend, temporal] of [["choco", false], ["alloy", false], ["z3", false], ["alloy", true], ["z3", true]] as const) {
  // [utest->req~configuration-reset~1]
  test(`${backend}${temporal ? " temporal" : ""}: loaded-source reload uses its captured imports without Compile, restores bounds and waits for Get instances without skipping the first result`, async t => {
    const service = await startService({ client: native, assets: path.resolve("dist") }); t.after(() => service.close());
    const owner = crypto.randomUUID();
    const post = async (route: string, body: object, who: string = owner) => {
      const response = await fetch(service.origin + "/api/session/" + route, { method: "POST", headers: { "Content-Type": "application/json", "X-Workbench-Session": who }, body: JSON.stringify(body) });
      return { status: response.status, body: await response.json() };
    };
    const serviceId = (await post("hello", {})).body.serviceId;
    const poll = async (sessionId: string): Promise<SessionPoll> => (await post("poll", { serviceId, sessionId, after: 0 })).body;
    const ready = async (id: string) => {
      const deadline = Date.now() + 30_000;
      while (Date.now() < deadline) { const p = await poll(id); if (p.snapshot.state === "ready") return p; if (p.snapshot.state === "closed") assert.fail(JSON.stringify(p.snapshot)); await delay(15); }
      assert.fail(JSON.stringify((await poll(id)).snapshot));
    };
    const action = async (id: string, action: object) => { const sent = await post("action", { serviceId, sessionId: id, requestId: crypto.randomUUID(), action }); assert.equal(sent.status, 202); return ready(id); };
    const source = { documentId: "captured", revision: 2, entry: "model.cfr", files: {
      "model.cfr": "//# OPTIONS --import=Base.cfr\nProduct : Base\n", "Base.cfr": "abstract Base\n  feature ?\n  cost -> int\n  [ cost >= 1 && cost <= 2 ]\n" } };
    if (temporal) source.files["model.cfr"] = "initial Anchor\nfinal Feature ?\n";
    const count = temporal ? 2 : 4;
    const original = { serviceId, sessionId: crypto.randomUUID(), requestId: crypto.randomUUID(), source, settings: { tool: "configure", backend, scope: 1, limit: 10 } };
    assert.equal((await post("start", original)).status, 202); const before = await ready(original.sessionId);
    assert.equal(before.snapshot.generation.records, count);
    const cost = before.snapshot.generation.declarations!.declarations.find(d => d.path.at(-1) === (temporal ? "Anchor" : "cost"))!;
    await action(original.sessionId, { kind: "named-scope", uid: cost.uid, value: 2 });
    if (backend !== "z3") await action(original.sessionId, { kind: "max-int", value: 8 });
    const bounds = (await poll(original.sessionId)).snapshot.generation.bounds;
    const closure = before.events.find(e => e.kind === "imports")!; assert.equal(closure.kind, "imports");
    const imports = { inputDigest: closure.closure.inputDigest, digest: closure.closure.digest };
    const candidate = { ...original, sessionId: crypto.randomUUID(), requestId: crypto.randomUUID(), imports, reloadFrom: original.sessionId };
    const wrongSource = { ...candidate, source: { ...source, revision: 3, files: { ...source.files, "model.cfr": "Wrong\n" } } };
    assert.equal((await post("start", wrongSource)).status, 409);
    assert.equal((await post("start", candidate, crypto.randomUUID())).status, 404);
    assert.equal((await post("start", { ...candidate, imports: { ...imports, digest: "0".repeat(64) } })).status, 409);
    assert.equal((await post("start", candidate)).status, 202);
    const reset = await ready(candidate.sessionId);
    assert.equal(reset.snapshot.reload!.status, "committed"); assert.equal(reset.snapshot.generation.records, 0);
    assert.deepEqual(reset.snapshot.generation.bounds, bounds);
    if (temporal) assert.equal(reset.snapshot.generation.bounds!.traceLength, 1); assert.equal(reset.snapshot.generation.outcome, null);
    assert.deepEqual(reset.snapshot.request.batch, { requested: 0, completed: 0 });
    assert.deepEqual(reset.events.filter(e => e.kind === "solutions"), []);
    assert.ok(reset.events.some(e => e.kind === "output" && e.output.text.includes("elements")), "provisional output remains visible");
    assert.equal((await post("start", candidate)).status, 202, "retry acknowledges the same empty generation");
    const generated = await action(candidate.sessionId, { kind: "next", count: 10 });
    assert.equal(generated.snapshot.generation.records, count); assert.equal(generated.snapshot.generation.outcome, "exhausted");
    const values = (p: SessionPoll) => {
      const identity = p.snapshot.generation.identity!, association = { identity, closureDigest: closure.closure.digest };
      const data = new ResultDataset(association, p.snapshot.generation.declarations!);
      data.append(association, p.events.flatMap(e => e.kind === "solutions" ? e.records : []));
      return data.records.map(r => r.states[0]!.nodes.map(n => [data.schema.declaration(n.declarationUid).path.at(-1), n.value.kind === "number" ? n.value.text : n.value.kind]).sort().toString()).sort();
    };
    assert.deepEqual(values(generated), values(before), "Get instances must include every restored optional-feature/value combination");
    assert.equal((await post("start", candidate)).body.generation.records, count, "retry after enumeration cannot reset again");
  });
}

// [utest->req~configuration-reset~1]
test("z3 temporal-to-static Configure Compile reload rejects fabricated trace bounds and preserves the original session", async t => {
  const service = await startService({ client: native, assets: path.resolve("dist") }); t.after(() => service.close());
  const owner = crypto.randomUUID();
  const post = async (route: string, body: object) => {
    const response = await fetch(service.origin + route, { method: "POST", headers: { "Content-Type": "application/json", "X-Workbench-Session": owner }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  const serviceId = (await post("/api/session/hello", {})).body.serviceId;
  const poll = async (sessionId: string): Promise<SessionPoll> => (await post("/api/session/poll", { serviceId, sessionId, after: 0 })).body;
  const wait = async (id: string, state: string) => {
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) { const p = await poll(id); if (p.snapshot.state === state) return p; await delay(15); }
    assert.fail(JSON.stringify((await poll(id)).snapshot));
  };
  const temporal = { documentId: "z3-switch", revision: 1, entry: "model.cfr", files: { "model.cfr": "initial Anchor\nfinal Feature ?\n" } };
  const original = { serviceId, sessionId: crypto.randomUUID(), requestId: crypto.randomUUID(), source: temporal, settings: { tool: "configure", backend: "z3", scope: 1, limit: 10 } };
  assert.equal((await post("/api/session/start", original)).status, 202);
  const loaded = await wait(original.sessionId, "ready"); assert.equal(loaded.snapshot.generation.bounds!.traceLength, 1);
  const edited = { documentId: "z3-switch", revision: 2, entry: "model.cfr", files: { "model.cfr": "Feature ?\n" } };
  const res = await fetch(service.origin + "/api/compile-all", { method: "POST", headers: { "Content-Type": "application/json", "X-Workbench-Session": owner }, body: JSON.stringify({ requestId: crypto.randomUUID(), source: edited }) });
  assert.equal(res.status, 200);
  const events = (await res.text()).trim().split("\n").map(l => JSON.parse(l));
  const done = events.find(e => e.type === "result").value;
  const candidate = { serviceId, sessionId: crypto.randomUUID(), requestId: crypto.randomUUID(), source: edited,
    settings: { tool: "configure", backend: "z3", scope: 1, limit: 10 }, imports: { inputDigest: done.closure.inputDigest, digest: done.closure.digest }, reloadFrom: original.sessionId };
  assert.equal((await post("/api/session/start", candidate)).status, 202);
  const failed = await wait(candidate.sessionId, "closed");
  assert.equal(failed.snapshot.reload!.status, "failed");
  assert.equal((await poll(original.sessionId)).snapshot.state, "ready");
});
