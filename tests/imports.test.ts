import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { ClaferToolchain, installationFromRoot } from "../server/toolchain.ts";
import { Workspace } from "../src/workspace/workspace.ts";
import { executeOperation } from "../src/workspace/operations.ts";
import type { CapturedSource, SourceClosure, SourceDocument } from "../src/toolchain/contract.ts";

const root = process.env.CLAFER_TOOLCHAIN_ROOT;
if (!root) throw new Error("Import checks require the pinned native toolchain");
const installation = installationFromRoot(root), client = new ClaferToolchain(installation);
const execute = promisify(execFile);
const source = (files: Record<string, string>, entry = "model.cfr"): SourceDocument => ({ documentId: "imports", revision: 3, entry, files });
let harness: string;
before(async () => {
  harness = await mkdtemp(path.join(tmpdir(), "clafer-import-tests-"));
  const java = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, "bin/java") : "java";
  await execute(java, ["-m", "jdk.compiler/com.sun.tools.javac.Main", "--release", "21", "-cp",
    `${path.resolve("dist/native")}${path.delimiter}${installation.compilerJar}`, "-d", harness, "tests/native/CaptureFixture.java"]);
});
after(async () => { await rm(harness, { recursive: true, force: true }); });

// [utest->req~compiler-workflow~1]
// [utest->req~source-imports~1]
test("one native compilation captures transitive/shared imports and leaves source options and exact solver values intact", async () => {
  const files = {
    "nested/model.cfr": '//# OPTIONS --import "../parts/shared base.cfr" --import=../parts/branch.cfr\nDevice : Base\n',
    "parts/shared base.cfr": "abstract Base\n  value -> integer = 3\n",
    "parts/branch.cfr": '//# OPTIONS --import="shared base.cfr"\nabstract Other : Base\n',
    "unused.cfr": "NotImported\n",
  };
  const model = source(files, "nested/model.cfr"), original = structuredClone(model);
  const all = await client.compileAll(model);
  assert.equal(all.status, "complete", JSON.stringify(all.outputs.map(o => [o.format, o.process.stdout, o.process.stderr])));
  assert.deepEqual(model, original);
  assert.deepEqual(new Set(all.closure!.files.map(f => f.id)), new Set(Object.keys(files).filter(f => f !== "unused.cfr")));
  assert.equal(all.closure!.files.find(f => f.id === model.entry)!.text, files[model.entry as keyof typeof files]);
  for (const output of all.outputs) {
    assert.deepEqual(output.identity, all.identity);
    assert.ok(output.artifact); assert.ok(output.artifacts.some(a => a.name.endsWith(".cfr-map")));
  }
  const direct = await client.compile(model, "clafer");
  assert.equal(all.outputs.find(o => o.format === "clafer")!.artifact, direct.artifact);
  const solved = await client.solve(model, { tool: "ide", backend: "choco", limit: 2 }, { imports: all.closure! });
  assert.equal(solved.outcome.kind, "exhausted");
  assert.equal(solved.closure!.digest, all.closure!.digest);
  assert.match(solved.records[0]!.json, /"value"\s*:\s*3/);
});

// [utest->req~source-imports~1]
test("native import failures stop compilation with useful raw errors and cannot escape the supplied bundle", async () => {
  for (const [files, pattern] of [
    [{ "model.cfr": '//# OPTIONS --import=missing.cfr\nA\n' }, /missing.cfr/],
    [{ "model.cfr": '//# OPTIONS --import=part.cfr\nA\n', "part.cfr": '//# OPTIONS --import=model.cfr\nB\n' }, /cycl/i],
    [{ "model.cfr": '//# OPTIONS --import=../outside.cfr\nA\n' }, /outside|root|allowed/i],
  ] as const) {
    const result = await client.compileAll(source(files));
    assert.equal(result.status, "failed"); assert.equal(result.closure, null); assert.deepEqual(result.outputs, []);
    assert.match(result.imports.stderr, pattern);
  }
});

// [utest->req~source-imports~1]
test("native URL closure capture freezes transitive imports across representations and later solving", async t => {
  let value = 3, requests = 0;
  const server = createServer((req, res) => {
    requests++; res.setHeader("Content-Type", "text/plain");
    if (req.url === "/remote/base.cfr") res.end('//# OPTIONS --import="types.cfr"\nabstract Base : Type\n');
    else if (req.url === "/remote/types.cfr") res.end(`abstract Type\n  value -> integer = ${value}\n`);
    else { res.statusCode = 404; res.end("missing"); }
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}/root.cfr`;
  const model = { ...source({ "model.cfr": '//# OPTIONS --import="remote/base.cfr"\nDevice : Base\n' }), importBase: base };
  const rejected = await client.compileAll(model);
  assert.equal(rejected.status, "failed"); assert.equal(requests, 0);
  await assert.rejects(client.loadSourceUrl(base), /public|private|loopback|blocked|non-public/i);
  assert.equal(requests, 0);
  const directory = await mkdtemp(path.join(harness, "fixture-")), manifest = path.join(directory, "manifest.json");
  await writeFile(path.join(directory, "model.cfr"), model.files["model.cfr"]!);
  const capture = async (): Promise<SourceClosure> => {
    await execute("java", ["-cp", `${harness}${path.delimiter}${path.resolve("dist/native")}${path.delimiter}${installation.compilerJar}`,
      "org.clafer.frontend.CaptureFixture", path.join(directory, "model.cfr"), directory, path.join(directory, "staged"), manifest, base]);
    const parsed = JSON.parse(await readFile(manifest, "utf8")) as { entry: string; files: CapturedSource[] };
    return { ...parsed, inputDigest: rejected.identity.sourceDigest, digest: createHash("sha256").update(JSON.stringify({ entry: parsed.entry, files: parsed.files })).digest("hex") };
  };
  const captured = await capture(); assert.equal(requests, 2);
  assert.ok(captured.files.some(f => f.id.endsWith("/remote/types.cfr") && /value -> integer = 3/.test(f.text)));
  value = 7;
  const compiled = await client.compileAll(model, { imports: captured });
  assert.equal(compiled.status, "complete"); assert.equal(compiled.closure!.digest, captured.digest); assert.equal(requests, 2);
  const solved = await client.solve(model, { tool: "ide", backend: "choco", limit: 2 }, { imports: captured });
  assert.equal(solved.outcome.kind, "exhausted"); assert.match(solved.records[0]!.json, /"value"\s*:\s*3/); assert.equal(requests, 2);
  const refreshed = await capture(); assert.notEqual(refreshed.digest, captured.digest); assert.equal(requests, 4);
  const next = await client.solve(model, { tool: "ide", backend: "choco", limit: 2 }, { imports: refreshed });
  assert.match(next.records[0]!.json, /"value"\s*:\s*7/); assert.equal(requests, 4);
  const invalid = { ...captured, files: captured.files.map(f => f.id.endsWith("/remote/types.cfr") ? { ...f, text: "abstract Type\n  [ missing ]\n" } : f) };
  invalid.digest = createHash("sha256").update(JSON.stringify({ entry: invalid.entry, files: invalid.files })).digest("hex");
  const failed = await client.compileAll(model, { imports: invalid });
  assert.equal(failed.status, "failed"); assert.equal(requests, 4);
  assert.ok(failed.outputs.some(output => output.diagnostics.some(d => d.file === base.replace("root.cfr", "remote/types.cfr") && d.line === 2 && d.column === 5)));
  const incomplete = { ...captured, files: captured.files.filter(f => !f.id.endsWith("/remote/types.cfr")) };
  incomplete.digest = createHash("sha256").update(JSON.stringify({ entry: incomplete.entry, files: incomplete.files })).digest("hex");
  const missing = await client.compileAll(model, { imports: incomplete });
  assert.equal(missing.status, "failed"); assert.match(missing.imports.stderr, /captured imports do not contain/); assert.equal(requests, 4);
  await assert.rejects(client.solve({ ...model, files: { "model.cfr": model.files["model.cfr"] + "Other\n" } },
    { tool: "ide", backend: "choco", limit: 2 }, { imports: captured }), /different source contents/);
});

// [utest->req~compiler-workflow~1]
test("unavailable Alloy export is independent of valid representations and exact real solving", async () => {
  const model = source({ "model.cfr": "value -> real\n[ value * 3 = 1 ]\n" });
  const all = await client.compileAll(model);
  assert.equal(all.status, "partial"); assert.equal(all.outputs.length, 7);
  assert.equal(all.outputs.find(o => o.format === "alloy")!.artifact, null);
  for (const format of ["json", "html", "clafer", "graph"]) assert.ok(all.outputs.find(o => o.format === format)!.artifact);
  const solved = await client.solve(model, { tool: "ide", backend: "auto", limit: 1 }, { imports: all.closure! });
  assert.equal(solved.observedBackend, "z3"); assert.match(solved.records[0]!.json, /1\/3/);
});

// [utest->req~compiler-workflow~1]
// [utest->req~compiler-diagnostics~1]
test("failed native compilation keeps diagnostic HTML separate from valid artifacts and reports companion locations", async () => {
  const all = await client.compileAll(source({
    "model.cfr": '//# OPTIONS --import=parts/base.cfr\nDevice : Base\n',
    "parts/base.cfr": "abstract Base\n  [ missing ]\n",
  }));
  assert.equal(all.status, "failed"); assert.deepEqual(all.outputs.map(o => o.format), ["json", "html"]);
  const html = all.outputs[1]!;
  assert.equal(html.artifact, null); assert.deepEqual(html.artifacts, []);
  assert.ok(html.diagnosticArtifact); assert.match(html.diagnosticArtifact.text, /missing/);
  assert.match(html.diagnosticArtifact.name, /\.errors\.html$/);
  assert.ok(html.diagnostics.some(d => d.file === "parts/base.cfr" && d.line === 2 && d.column === 5));
});

// [utest->req~compiler-workflow~1]
// [utest->req~workspace-operations~1]
test("compiled import capture stays with its source revision; cancellation before reuse remains a completed cancelled run", async () => {
  const w = new Workspace({ title: "Model", entry: "model.cfr", files: { "model.cfr": "A\n" } });
  const compiled = w.begin("compile-all"); assert.equal(await executeOperation(w, client, compiled), true);
  const solving = w.begin("solve"); assert.ok(solving.imports);
  w.cancel(solving.ticket); assert.equal(await executeOperation(w, client, solving), true);
  const cancelled = w.document()!.runs.at(-1)!.result;
  assert.equal(cancelled?.kind, "solve"); if (cancelled?.kind === "solve") assert.equal(cancelled.value.outcome.kind, "cancelled");
  w.editFile("model.cfr", "B\n"); assert.equal(w.begin("solve").imports, undefined);
});

// [utest->req~compiler-workflow~1]
test("cancelling between native format passes retains completed artifacts and stops the remaining passes", async () => {
  const controller = new AbortController();
  const all = await client.compileAll(source({ "model.cfr": "A\n" }), {
    signal: controller.signal, onOutput: event => { if (event.text.includes("<!DOCTYPE html>")) controller.abort(); },
  });
  assert.equal(all.status, "cancelled"); assert.ok(all.outputs[0]!.artifact);
  assert.ok(all.outputs.length <= 2); assert.ok(all.outputs.at(-1)!.process.stdout.length > 0);
});
