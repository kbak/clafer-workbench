import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { ClaferToolchain, installationFromRoot } from "../server/toolchain.ts";
import { compilerDiagnostics, collectCompilation } from "../server/compiler.ts";
import { Workspace } from "../src/workspace/workspace.ts";
import { executeOperation } from "../src/workspace/operations.ts";
import type { CompilerFormat, SourceDocument } from "../src/toolchain/contract.ts";

const root = process.env.CLAFER_TOOLCHAIN_ROOT;
if (!root) throw new Error("Compiler tests require the pinned native toolchain");
const installation = installationFromRoot(root), client = new ClaferToolchain(installation);
const source = (text: string, files = {}): SourceDocument => ({ documentId: "model", revision: 4, entry: "model.cfr", files: { "model.cfr": text, ...files } });
const temporal = "Machine\n  xor mode\n    initial idle\n    active\n  [ mode.idle --> mode.active ]\n";

// [utest->req~compiler-artifacts~1]
test("all compiler representations retain native content, names and metadata; rich and core differ", async () => {
  const outputs = new Map<CompilerFormat, string>();
  for (const format of ["clafer", "core", "json", "alloy", "html", "graph", "cvlgraph"] as const) {
    const result = await client.compile(source(temporal), format);
    assert.equal(result.process.code, 0, result.process.stdout);
    assert.equal(result.artifacts[0]!.text, result.process.stdout);
    assert.equal(result.artifact, result.artifacts[0]!.text);
    const uid = result.artifacts.find(a => a.name === "model.cfr-map");
    assert.ok(uid);
    assert.ok(JSON.parse(uid.text).some((entry: { fqName: string; uid: string }) => entry.fqName.includes("Machine") && entry.uid === "Machine"));
    outputs.set(format, result.artifact!);
    assert.doesNotMatch(result.artifact!, /\/tmp\/clafer-run-/);
    if (format === "clafer" || format === "core") {
      const scopes = result.artifacts.find(a => a.name.endsWith(".cfr-scope")); assert.ok(scopes);
      assert.match(scopes.text, /"lpqName": "Machine"/);
    }
    if (format === "alloy") {
      assert.equal(result.artifacts[0]!.name, "model.als");
      assert.ok(result.artifacts.some(a => a.name === "model.map.json"));
      assert.ok(result.artifacts.some(a => a.name === "model.cfr-scope"));
    }
    if (format === "graph" || format === "cvlgraph") {
      assert.match(result.artifact!, /digraph/); assert.match(result.preview!, /<svg/);
      assert.equal(result.previewError, undefined);
    }
  }
  assert.match(outputs.get("clafer")!, /initial/);
  assert.match(outputs.get("core")!, /--core/);
  assert.notEqual(outputs.get("clafer"), outputs.get("core"));
  assert.match(outputs.get("core")!, /model.cfr/); // Native provenance, not a reconstructed origin.
  assert.match(outputs.get("html")!, /<!DOCTYPE html>/);
  assert.ok(JSON.parse(outputs.get("json")!).iModule);
});

// [utest->req~compiler-artifacts~1]
test("representation flags match direct native export and source options retain their meaning", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "compiler-parity-"));
  try {
    const model = "// retained comment\nabstract Unused\nA\n  port -> integer = 3\n";
    const file = path.join(directory, "model.cfr"); await writeFile(file, model);
    for (const [format, mode, flags, suffix] of [
      ["clafer", "clafer", [], "des.cfr"], ["core", "clafer", ["--core", "--record-provenance"], "core.cfr"],
      ["alloy", "alloy", ["--keep-unused"], "als"], ["html", "html", ["--self-contained", "--add-comments"], "html"],
    ] as const) {
      execFileSync("java", ["-jar", installation.compilerJar, "-m", mode, "--no-stats", ...flags, file], { cwd: directory });
      const direct = await readFile(path.join(directory, `model.${suffix}`), "utf8");
      const result = await client.compile(source(model), format);
      // The native console adds a newline; HTML file headers retain its staging path.
      const clean = (value: string) => value.replaceAll(directory + "/", "").replace(/\/tmp\/clafer-run-[^/]+\//g, "").trim();
      assert.equal(clean(result.artifact!), clean(direct));
    }
    const core = await client.compile(source("//# OPTIONS --core\nA\n"), "clafer");
    assert.equal(core.artifacts[0]!.name, "model.core.cfr");
    assert.equal(core.artifacts[0]!.label, "Core Explicit Clafer");
  } finally { await rm(directory, { recursive: true, force: true }); }
});

// [utest->req~compiler-artifacts~1]
test("compile captures requested scope strategy independently of later setting changes", async () => {
  const w = new Workspace({ title: "Model", entry: "model.cfr", files: { "model.cfr": "A 3\n" } });
  w.setSettings({ ...w.document()!.settings, scopeStrategy: "none" });
  const op = w.begin("compile", "clafer");
  const pending = executeOperation(w, client, op);
  w.setSettings({ ...w.document()!.settings, scopeStrategy: "simple" });
  assert.equal(await pending, true);
  const run = w.document()!.runs[0]!;
  assert.equal(run.result?.kind, "compile");
  if (run.result?.kind === "compile") {
    assert.deepEqual(run.result.value.requested, { scopeStrategy: "none" });
    const fast = await client.compile(op.source, "clafer", { compiler: { scopeStrategy: "simple" } });
    const scopeText = (artifacts: typeof fast.artifacts) => artifacts.find(a => a.name.endsWith(".cfr-scope"))!.text;
    assert.notEqual(scopeText(run.result.value.artifacts), scopeText(fast.artifacts));
  }
});

// [utest->req~compiler-diagnostics~1]
test("native parse/resolver failures link to exact supplied files and lines in every representation", async () => {
  for (const format of ["json", "clafer", "core", "alloy", "html", "graph", "cvlgraph"] as const) {
    const result = await client.compile(source('//# OPTIONS --import="parts/base.cfr"\nA : Base\n', {
      "parts/base.cfr": "abstract Base\n  [ missing ]\n",
    }), format);
    assert.equal(result.artifact, null); assert.deepEqual(result.artifacts, []);
    assert.ok(result.diagnostics.some(d => d.file === "parts/base.cfr" && d.line === 2 && d.column === 5 && /missing/.test(d.message)), JSON.stringify(result.diagnostics));
    assert.match(result.process.stdout, /missing/);
  }
  const parse = await client.compile(source("A\n  [ ( ]\n"));
  assert.equal(parse.artifact, null); assert.equal(parse.diagnostics[0]!.file, "model.cfr");
  const options = await client.compile(source("A\n"), "json", { compiler: { scopeStrategy: "wrong" as "none" } }).catch(e => e);
  assert.match(options.message, /Unsupported compiler options/);
});

// [utest->req~compiler-diagnostics~1]
test("unrecognized locations remain unlinked and successful artifacts do not create error annotations", () => {
  const process = { end: "exited" as const, code: 1, signal: null, stderr: "", stdout: "Compile error at /outside.cfr:2:3...\nFailure\n" };
  assert.deepEqual(compilerDiagnostics(source("A"), process, "/root"), [{ severity: "error", message: "Failure" }]);
  assert.deepEqual(compilerDiagnostics(source("A"), { ...process, code: 0 }, "/root"), []);
  const remote = compilerDiagnostics(source("A"), { ...process, stdout: "Compile error at https://example.org/lib.cfr:3:2...\nFailure\n" }, "/root");
  assert.equal(remote[0]!.file, "https://example.org/lib.cfr");
});

// [utest->req~compiler-artifacts~1]
test("a missing graph renderer keeps the native DOT and reports an explicit preview failure", async () => {
  const compiled = await client.compile(source("A\n"), "graph");
  const directory = await mkdtemp(path.join(tmpdir(), "compiler-preview-")), previousPath = process.env.PATH;
  try {
    process.env.PATH = directory;
    const rendered = await collectCompilation(source("A\n"), "graph", compiled.process, directory);
    assert.equal(rendered.artifact, compiled.artifact);
    assert.equal(rendered.artifacts[0]!.name, "model.dot");
    assert.equal(rendered.preview, undefined);
    assert.match(rendered.previewError!, /Graph preview unavailable/);
  } finally {
    if (previousPath === undefined) delete process.env.PATH; else process.env.PATH = previousPath;
    await rm(directory, { recursive: true, force: true });
  }
});
