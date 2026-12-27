import { test, before } from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { ClaferToolchain, installationFromRoot } from "../server/toolchain.ts";
import { TOOLCHAIN } from "../src/toolchain/contract.ts";
import type { SourceDocument, RawOutput } from "../src/toolchain/contract.ts";

const root = process.env.CLAFER_TOOLCHAIN_ROOT;
if (!root) throw new Error("Set CLAFER_TOOLCHAIN_ROOT and prepare the pinned toolchain before integration tests");
const toolchain = new ClaferToolchain(installationFromRoot(root));
const source = (text: string, extra: Record<string, string> = {}): SourceDocument => ({
  documentId: "draft", revision: 7, entry: "model.cfr", files: { "model.cfr": text, ...extra },
});

before(async () => {
  assert.equal(execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(), TOOLCHAIN.revision);
  await toolchain.verifyInstallation();
});

// [utest->req~native-commands~1]
test("operations reject an unverified toolchain instead of claiming the supported revision", async () => {
  const unavailable = new ClaferToolchain(installationFromRoot(tmpdir()));
  await assert.rejects(unavailable.compile(source("A\n")), /does not match/);
});

// [utest->req~native-source-identity~1]
test("compile the captured entry and companion imports with stable source/run identity", async () => {
  const files = { "model.cfr": "//# OPTIONS --import=parts/base.cfr\ncomponent : Base\n", "parts/base.cfr": "abstract Base\n  port -> integer = 3\n" };
  const document = { ...source(""), files };
  const events: (RawOutput & { identity: { runId: string } })[] = [];
  const pending = toolchain.compile(document, "json", { onOutput: e => events.push(e) });
  files["model.cfr"] = "does not compile ???";
  const result = await pending;
  assert.equal(result.process.code, 0, result.process.stderr);
  assert.match(result.artifact!, /component/);
  assert.match(result.artifact!, /port/);
  assert.equal(result.identity.documentId, "draft");
  assert.equal(result.identity.revision, 7);
  assert.ok(events.length > 0);
  assert.ok(events.every(e => e.identity.runId === result.identity.runId));
  const again = await toolchain.compile(source("//# OPTIONS --import=parts/base.cfr\ncomponent : Base\n", { "parts/base.cfr": "abstract Base\n  port -> integer = 3\n" }));
  assert.equal(result.identity.sourceDigest, again.identity.sourceDigest);
  assert.notEqual(result.identity.runId, again.identity.runId);
});

// [utest->req~native-source-identity~1]
test("invalid source bundles fail before execution and compilation diagnostics retain output", async () => {
  await assert.rejects(toolchain.compile(source("A", { "../outside.cfr": "B" })), /relative/);
  await assert.rejects(toolchain.compile({ ...source("A"), entry: "missing.cfr" }), /Entry/);
  const result = await toolchain.compile(source("A\n  [ missing ]\n"));
  assert.notEqual(result.process.code, 0);
  assert.equal(result.artifact, null);
  assert.match(result.process.stderr + result.process.stdout, /missing/);
});

// [utest->req~native-source-identity~1]
test("the native importer cannot read a local file outside the supplied workspace", async () => {
  const external = await mkdtemp(path.join(tmpdir(), "clafer-external-import-"));
  try {
    const file = path.join(external, "outside.cfr");
    await writeFile(file, "ExternalDeclaration\n");
    const result = await toolchain.compile(source(`//# OPTIONS --import=${file}\nLocal\n`));
    assert.notEqual(result.process.code, 0);
    assert.equal(result.artifact, null);
    assert.match(result.process.stderr + result.process.stdout, /import|root|outside/i);
  } finally { await rm(external, { recursive: true, force: true }); }
});

for (const backend of ["choco", "alloy", "z3"] as const) {
  // [utest->req~native-commands~1]
  // [utest->req~native-results~1]
  // [utest->req~native-outcomes~1]
  test(`real ${backend} enumeration distinguishes a cap from proven exhaustion`, async () => {
    const model = source("Device\n  port -> integer = 3\n");
    const limited = await toolchain.solve(model, { backend, tool: "ide", limit: 1, scope: 1 });
    assert.equal(limited.outcome.kind, "limited", JSON.stringify(limited));
    assert.equal(limited.records.length, 1);
    assert.match(limited.records[0]!.json, /port/);
    const exhausted = await toolchain.solve(model, { backend, tool: "ide", limit: 2, scope: 1 });
    assert.deepEqual(exhausted.outcome, { kind: "exhausted", count: 1 }, JSON.stringify(exhausted));
    const infeasible = await toolchain.solve(source("A\n[ no A ]\n"), { backend, tool: "ide", limit: 2 });
    assert.equal(infeasible.outcome.kind, "infeasible-within-bounds", JSON.stringify(infeasible));
  });
}

// [utest->req~native-commands~1]
// [utest->req~native-results~1]
test("native Auto resolves exact reals to Z3 without numeric rounding", async () => {
  const result = await toolchain.solve(source("value -> real\n[ value * 3 = 1 ]\n"), { backend: "auto", tool: "ide", limit: 1 });
  assert.equal(result.outcome.kind, "limited", JSON.stringify(result));
  assert.equal(result.observedBackend, "z3");
  assert.match(result.records[0]!.json, /"exact"\s*:\s*"1\/3"/);
  const big = await toolchain.solve(source("value -> integer = 9007199254740993\n"), { backend: "z3", tool: "ide", limit: 1 });
  assert.equal(big.outcome.kind, "limited", JSON.stringify(big));
  assert.match(big.records[0]!.json, /9007199254740993/);
});

// [utest->req~native-commands~1]
// [utest->req~native-results~1]
test("temporal Auto returns native traces and Configurator uses length one", async () => {
  const temporal = source("Machine\n  xor mode\n    initial idle\n    active\n  [ mode.idle --> mode.active ]\n");
  const trace = await toolchain.solve(temporal, { backend: "auto", tool: "ide", limit: 1, traceLength: 3 });
  assert.equal(trace.outcome.kind, "limited", JSON.stringify(trace));
  assert.equal(trace.observedBackend, "alloy");
  assert.equal(trace.records[0]!.kind, "trace");
  assert.ok(JSON.parse(trace.records[0]!.json).states.length >= 2);
  const configuration = await toolchain.solve(source("initial feature\n"), { backend: "alloy", tool: "configure", limit: 2 });
  assert.ok(configuration.records.length > 0, JSON.stringify(configuration));
  for (const record of configuration.records) assert.equal(JSON.parse(record.json).states.length, 1);
});

// [utest->req~native-results~1]
// [utest->req~native-outcomes~1]
test("optimization preserves native records and raw output", async () => {
  const model = source("Product\n  score -> integer\n  [ score >= 0 ]\n  [ score <= 2 ]\n<< maximize Product.score >>\n");
  for (const backend of ["choco", "z3"] as const) {
    const result = await toolchain.solve(model, { backend, tool: "optimize", limit: 10, scope: 1 });
    assert.equal(result.outcome.kind, "exhausted", JSON.stringify(result));
    assert.ok(result.records.length > 0);
    assert.match(result.records[0]!.json, /"value"\s*:\s*2/);
    assert.match(result.process.stdout, /Optimiz/);
  }
});

// [utest->req~native-process~1]
// [utest->req~native-source-identity~1]
test("cancelling a real invocation retains its identity and reports cancellation", async () => {
  const controller = new AbortController();
  const result = await toolchain.solve(source("A ?\n"), { backend: "choco", tool: "ide", limit: 100 }, {
    signal: controller.signal, onOutput: () => controller.abort(),
  });
  assert.equal(result.outcome.kind, "cancelled");
  assert.equal(result.identity.documentId, "draft");
  assert.ok(result.process.stdout.length + result.process.stderr.length > 0);
});
