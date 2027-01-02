import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import path from "node:path";
import { connect } from "node:net";
import { once } from "node:events";
import { startService } from "../server/http.ts";
import { ClaferToolchain, installationFromRoot } from "../server/toolchain.ts";
import { ImportCache } from "../server/import-cache.ts";
import { NativeClient } from "../src/client/native-client.ts";
import type { AnalysisClient } from "../src/workspace/operations.ts";
import { renderSolution } from "../server/solution-view.ts";
import { TOOLCHAIN } from "../src/toolchain/contract.ts";
import type { SolutionViewRequest } from "../src/results/views.ts";

// [utest->req~shell-transport~1]
// [utest->req~solution-render~1]
// [utest->req~result-schema~1]
test("solution-view requests reject schema and cumulative decimal expansion before native launch", async () => {
  const client: AnalysisClient = {
    compile: async () => { throw new Error("Unexpected compile"); },
    solve: async () => { throw new Error("Unexpected solve"); },
    // Missing Java ensures that a preflight regression cannot launch expensive
    // native rendering, and produces a different error than the expected limit.
    solutionViews: (view, options) => renderSolution({ ...installationFromRoot("/unavailable"), java: "/unavailable/java" }, view, options),
  };
  const service = await startService({ client, assets: path.resolve("dist") });
  const view: SolutionViewRequest = {
    association: { identity: { runId: "run", documentId: "document", revision: 1, sourceDigest: "source", toolchainRevision: TOOLCHAIN.revision }, closureDigest: "closure" },
    backend: "z3", ordinal: 1, previous: null, record: { kind: "instance", json: '{"elements":[]}' },
    declarations: { error: null, declarations: [{ uid: "value", path: ["value"], abstract: false,
      shape: { parent: null, super: null, cardinality: { min: 0, max: -1 }, groupCardinality: { min: 0, max: -1, keyword: false },
        reference: { primitive: "decimal", targets: [], set: false }, wireReference: "decimal" } }] },
  };
  const state = (count: number) => ({ formatVersion: 2, elements: Array.from({ length: count }, (_, i) =>
    ({ uid: `value$${i}`, declarationUid: "value", elements: [], value: "1e1000000" })) });
  const record = (count: number) => ({ kind: "instance" as const, json: JSON.stringify(state(count)) });
  const chain = Array.from({ length: 1500 }, (_, i) => ({ uid: `D${i}`, path: [`D${i}`], abstract: true,
    shape: { parent: null, super: i ? `D${i - 1}` : null, cardinality: { min: 1, max: 1 }, groupCardinality: { min: 0, max: -1, keyword: false }, reference: null, wireReference: null } }));
  const cases: [SolutionViewRequest, RegExp][] = [
    [{ ...view, declarations: { error: null, declarations: chain } }, /Declaration expansion exceeds/],
    [{ ...view, record: record(20) }, /cumulative 16 MiB/],
    [{ ...view, ordinal: 2, previous: record(10), record: record(10) }, /cumulative 16 MiB/],
    [{ ...view, record: { kind: "trace", json: JSON.stringify({ states: [state(10), state(10)], loop: 0 }) } }, /cumulative 16 MiB/],
  ];
  try {
    for (const [input, expected] of cases) {
      const before = JSON.stringify(input);
      const response = await fetch(`${service.origin}/api/solution-views`, { method: "POST",
        headers: { "Content-Type": "application/json", "X-Workbench-Session": crypto.randomUUID() },
        body: JSON.stringify({ requestId: crypto.randomUUID(), view: input }) });
      const events = (await response.text()).trim().split("\n").map(line => JSON.parse(line));
      assert.equal(events.at(-1).type, "error"); assert.match(events.at(-1).message, expected);
      assert.equal(JSON.stringify(input), before, "rejection preserves the exact input records");
      const health = await (await fetch(`${service.origin}/api/health`)).json() as { jobs: { active: number } };
      assert.equal(health.jobs.active, 0, "rejected requests release their job slots");
    }
  } finally { await service.close(); }
});

// [utest->req~shell-transport~1]
test("reject foreign origins, malformed bodies and oversized requests before native invocation", async () => {
  let invoked = false;
  const reject = async (): Promise<never> => { invoked = true; throw new Error("Unexpected invocation"); };
  const client: AnalysisClient = { compile: reject, solve: reject };
  const service = await startService({ client, assets: path.resolve("dist") });
  try {
    const headers = { "Content-Type": "application/json", "X-Workbench-Session": crypto.randomUUID() };
    const post = (body: string, extra = {}) => fetch(`${service.origin}/api/compile`, { method: "POST", headers: { ...headers, ...extra }, body });
    assert.equal((await post("{}", { Origin: "https://foreign.example" })).status, 403);
    const foreignHost = await new Promise<number>(resolve => {
      const req = request(`${service.origin}/api/compile`, { method: "POST", headers: { ...headers, Host: "foreign.example" } }, res => { res.resume(); resolve(res.statusCode!); });
      req.end("{}");
    });
    assert.equal(foreignHost, 403);
    assert.equal((await post("not JSON")).status, 400);
    assert.equal((await post(JSON.stringify({ requestId: crypto.randomUUID(), source: {} }))).status, 400);
    assert.equal((await post("x".repeat(16 * 1024 * 1024 + 1))).status, 413);
    assert.equal((await post("{}", { "Content-Type": "text/plain" })).status, 415);
    assert.equal(invoked, false);
  } finally { await service.close(); }
});

// [utest->req~shell-transport~1]
test("a foreign tab cannot cancel a native run and cancellation retains its terminal result", async () => {
  const root = process.env.CLAFER_TOOLCHAIN_ROOT;
  if (!root) throw new Error("The pinned native toolchain is required");
  const service = await startService({ client: new ClaferToolchain(installationFromRoot(root)), assets: path.resolve("dist") });
  try {
    const session = crypto.randomUUID(), requestId = crypto.randomUUID();
    const headers = { "Content-Type": "application/json", "X-Workbench-Session": session };
    const response = await fetch(`${service.origin}/api/solve`, { method: "POST", headers, body: JSON.stringify({ requestId,
      source: { documentId: "document", revision: 1, entry: "model.cfr", files: { "model.cfr": "A ?\n" } },
      settings: { backend: "auto", tool: "ide", limit: 100000 } }) });
    const reader = response.body!.getReader();
    let output = new TextDecoder().decode((await reader.read()).value);
    assert.match(output, /started/);
    const foreign = await fetch(`${service.origin}/api/cancel`, { method: "POST", headers: { ...headers, "X-Workbench-Session": crypto.randomUUID() }, body: JSON.stringify({ requestId }) });
    assert.equal(foreign.status, 404);
    const cancelled = await fetch(`${service.origin}/api/cancel`, { method: "POST", headers, body: JSON.stringify({ requestId }) });
    assert.equal(cancelled.status, 202);
    const decoder = new TextDecoder();
    while (true) { const { value, done } = await reader.read(); output += decoder.decode(value, { stream: !done }); if (done) break; }
    const events = output.trim().split("\n").map(line => JSON.parse(line));
    assert.equal(events.at(-1).type, "result");
    assert.equal(events.at(-1).value.outcome.kind, "cancelled");
    assert.equal(events.at(-1).value.identity.documentId, "document");
  } finally { await service.close(); }
});

// [utest->req~shell-transport~1]
test("a stream ending without a terminal result is a connection failure", async () => {
  const server = createServer((_req, res) => { res.writeHead(200, { "Content-Type": "application/x-ndjson" }); res.end(); });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const client = new NativeClient(`http://127.0.0.1:${address.port}`, crypto.randomUUID());
  try {
    await assert.rejects(client.compile({ documentId: "document", revision: 0, entry: "model.cfr", files: { "model.cfr": "A\n" } }, "json",
      { signal: new AbortController().signal, onOutput: () => {} }), /before a complete native result/);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});

// [utest->req~shell-transport~1]
test("concurrency rejection is explicit and disconnected responses abort their exact operations", async () => {
  const signals: AbortSignal[] = [];
  const client: AnalysisClient = {
    compile: async (_source, _format, options) => {
      signals.push(options.signal);
      await new Promise<void>(resolve => options.signal.addEventListener("abort", () => resolve(), { once: true }));
      throw new Error("Disconnected");
    },
    solve: async () => { throw new Error("Unexpected solve"); },
  };
  const service = await startService({ client, assets: path.resolve("dist") });
  const responses: Response[] = [];
  try {
    const headers = { "Content-Type": "application/json", "X-Workbench-Session": crypto.randomUUID() };
    const post = () => fetch(`${service.origin}/api/compile`, { method: "POST", headers, body: JSON.stringify({ requestId: crypto.randomUUID(),
      source: { documentId: "document", revision: 0, entry: "model.cfr", files: { "model.cfr": "A\n" } } }) });
    for (let i = 0; i < 4; i++) responses.push(await post());
    const rejected = await post(); assert.equal(rejected.status, 429);
    assert.match(await rejected.text(), /Four operations/);
    assert.equal(signals.length, 4);
    await responses[0]!.body!.cancel();
    await new Promise<void>(resolve => {
      if (signals[0]!.aborted) resolve(); else signals[0]!.addEventListener("abort", () => resolve(), { once: true });
    });
    assert.equal(signals[0]!.aborted, true);
    assert.ok(signals.slice(1).every(signal => !signal.aborted));
  } finally { await Promise.all(responses.slice(1).map(response => response.body!.cancel())); await service.close(); }
});

// [utest->req~shell-transport~1]
test("cancellation before submission reaches native execution as a pre-aborted request", async () => {
  const root = process.env.CLAFER_TOOLCHAIN_ROOT;
  if (!root) throw new Error("The pinned native toolchain is required");
  const service = await startService({ client: new ClaferToolchain(installationFromRoot(root)), assets: path.resolve("dist") });
  try {
    const client = new NativeClient(service.origin, crypto.randomUUID());
    const controller = new AbortController(); controller.abort();
    const result = await client.compile({ documentId: "cancelled", revision: 0, entry: "model.cfr", files: { "model.cfr": "A\n" } }, "json", {
      signal: controller.signal, onOutput: () => { assert.fail("A pre-aborted native operation cannot emit output"); },
    });
    assert.equal(result.process.end, "cancelled");
    assert.equal(result.artifact, null);
  } finally { await service.close(); }
});

// [utest->req~source-imports~1]
// [utest->req~shell-transport~1]
test("compiled import references survive HTTP solving only in their originating tab and source snapshot", async () => {
  const root = process.env.CLAFER_TOOLCHAIN_ROOT; if (!root) throw new Error("Native toolchain required");
  const service = await startService({ client: new ClaferToolchain(installationFromRoot(root)), assets: path.resolve("dist") });
  try {
    const client = new NativeClient(service.origin, crypto.randomUUID()), other = new NativeClient(service.origin, crypto.randomUUID());
    const model = { documentId: "capture", revision: 2, entry: "model.cfr", files: {
      "model.cfr": '//# OPTIONS --import=base.cfr\nDevice : Base\n', "base.cfr": "abstract Base\n  value -> integer = 3\n",
    } };
    const options = { signal: new AbortController().signal, onOutput: () => {} };
    const compiled = await client.compileAll(model, options); assert.equal(compiled.status, "complete");
    const captured = { ...options, imports: compiled.closure! }, settings = { tool: "ide" as const, backend: "choco" as const, limit: 2 };
    const solved = await client.solve(model, settings, captured);
    assert.equal(solved.closure!.digest, compiled.closure!.digest); assert.equal(solved.outcome.kind, "exhausted");
    assert.match(solved.records[0]!.json, /"value"\s*:\s*3/);
    await assert.rejects(other.solve(model, settings, captured), /no longer available in this session/);
    await assert.rejects(client.solve({ ...model, files: { ...model.files, "base.cfr": "abstract Base\n  value -> integer = 4\n" } }, settings, captured), /different source contents/);
  } finally { await service.close(); }
});

// [utest->req~source-imports~1]
test("capture retention is bounded and eviction cannot resolve to a different tab or source", () => {
  const make = (inputDigest: string, text = "A\n") => ({ inputDigest, digest: text, entry: "model.cfr", files: [{ id: "model.cfr", path: "model.cfr", text }] });
  const cache = new ImportCache(2500, 2), a = make("first"), b = make("second"), c = make("third");
  cache.put("tab", a); cache.put("tab", b); assert.equal(cache.get("other", a), undefined);
  assert.equal(cache.get("tab", a), a); cache.put("tab", c);
  assert.equal(cache.get("tab", b), undefined); assert.equal(cache.get("tab", a), a);
  const oversized = make("large", "A".repeat(2500)); cache.put("tab", oversized);
  assert.equal(cache.get("tab", oversized), undefined); assert.equal(cache.get("tab", c), c);
});

// [utest->req~solution-render~1]
// [utest->req~shell-transport~1]
test("retained solution rendering crosses HTTP without invoking search and preserves capture identity", async () => {
  const root = process.env.CLAFER_TOOLCHAIN_ROOT; if (!root) throw new Error("Native toolchain required");
  const native = new ClaferToolchain(installationFromRoot(root));
  const solved = await native.solve({ documentId: "captured", revision: 4, entry: "model.cfr", files: { "model.cfr": "A\n  value -> int = 3\n" } }, { tool: "ide", backend: "choco", limit: 1 });
  assert.ok(solved.records[0]);
  const view = { association: { identity: solved.identity, closureDigest: solved.closure!.digest }, declarations: solved.declarations!, backend: "choco" as const, ordinal: 1, record: solved.records[0]!, previous: null };
  const unexpected = async (): Promise<never> => { throw new Error("Rendering must not compile or search"); };
  const service = await startService({ client: { compile: unexpected, solve: unexpected, solutionViews: (request, options) => native.solutionViews(request, options) }, assets: path.resolve("dist") });
  try {
    const client = new NativeClient(service.origin, crypto.randomUUID()), options = { signal: new AbortController().signal, onOutput: () => assert.fail("Rendering must not append solver output") };
    const rendered = await client.solutionViews(view, options);
    assert.deepEqual(rendered.association, view.association); assert.deepEqual(rendered.record, view.record);
    assert.match(rendered.full.text, /value(?:\$[0-9]+)? -> 3/); assert.match(rendered.full.svg!, /<svg/);
    await assert.rejects(client.solutionViews({ ...view, ordinal: 2 }, options), /immediate predecessor/);
    await assert.rejects(client.solutionViews({ ...view, declarations: { declarations: [], error: "missing" } }, options), /metadata unavailable/);
    await assert.rejects(client.solutionViews(view, { ...options, signal: AbortSignal.abort() }), /cancelled/);
    const headers = { "Content-Type": "application/json", "X-Workbench-Session": crypto.randomUUID() };
    const response = await fetch(`${service.origin}/api/solution-views`, { method: "POST", headers: { ...headers, Origin: "https://foreign.example" }, body: JSON.stringify({ requestId: crypto.randomUUID(), view }) });
    assert.equal(response.status, 403);
    const missing = await fetch(`${service.origin}/api/solution-views`, { method: "POST", headers, body: JSON.stringify({ requestId: crypto.randomUUID() }) });
    assert.match(await missing.text(), /Invalid captured solution/);
  } finally { await service.close(); }
});

// [utest->req~shell-transport~1]
test("service shutdown finishes with an accepted browser preconnection that sent no request", async () => {
  const unexpected = async (): Promise<never> => { throw new Error("No native operation was requested"); };
  const service = await startService({ client: { compile: unexpected, solve: unexpected }, assets: path.resolve("dist") });
  const socket = connect(Number(new URL(service.origin).port), "127.0.0.1");
  const accepted = once(service.server, "connection");
  await Promise.all([once(socket, "connect"), accepted]);
  const closing = service.close();
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([closing, new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error("Shutdown waited for a connection with no request")), 1000);
    })]);
    assert.equal(service.server.listening, false);
  } finally { clearTimeout(timer); socket.destroy(); await closing; }
});
