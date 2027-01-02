import path from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, readlink, mkdtemp, writeFile, stat, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { ClaferToolchain, installationFromRoot } from "../server/toolchain.ts";
import type { NativeSession } from "../server/native-session.ts";
import type { SolutionViewRequest } from "../src/results/views.ts";
import type { SourceDocument, SolutionRecord } from "../src/toolchain/contract.ts";
import { renderSolution } from "../server/solution-view.ts";
import { readSolutions } from "../src/toolchain/protocol.ts";
import { runProcess } from "../server/process.ts";
const root = process.env.CLAFER_TOOLCHAIN_ROOT;
if (!root) throw new Error("Solution views require the pinned native toolchain");
const toolchain = new ClaferToolchain(installationFromRoot(root));
const source = (text: string): SourceDocument => ({ documentId: "draft", revision: 1, entry: "model.cfr", files: { "model.cfr": text } });
async function graph(session: NativeSession): Promise<string> {
  const reply = await session.command("dot"); assert.equal(reply.end, "ready", reply.stderr);
  const file = /^Saved to (.+\.dot)$/m.exec(reply.stdout)?.[1]; assert.ok(file, reply.stdout); return readFile(path.resolve(await readlink(`/proc/${session.pid}/cwd`), file), "utf8");
}
function dotLabels(dot: string): string[] {
  return [...dot.matchAll(/(?:instance|S[0-9]+) \[label="((?:\\.|[^"\\])*)"/gu)].map(match => match[1]!.replace(/\\(.)/gu, (_, char: string) => char === "l" ? "\n" : char));
}
function request(session: NativeSession, backend: "choco" | "alloy" | "z3", record: SolutionRecord, previous: SolutionRecord | null, ordinal: number): SolutionViewRequest {
  return { association: { identity: session.identity, closureDigest: session.closure.digest }, declarations: session.declarations, backend, ordinal, record, previous };
}

for (const backend of ["choco", "alloy", "z3"] as const) {
  // [utest->req~solution-render~1]
  test(`${backend}: retained full/Diff graphs equal the live native same-solution exports`, async t => {
    const opened = await toolchain.openSession(source('abstract Base\n  value -> int = 2\nItem : Base 2\nlink -> Base\nA ?\nB ?\n'), { backend, tool: "ide", limit: 1, scope: 3 });
    const session = opened.session!; assert.ok(session); t.after(() => session.terminate());
    let reply = await session.started, previous: SolutionRecord | null = null;
    for (let ordinal = 1; ordinal <= 2; ordinal++) {
      if (ordinal > 1) reply = await session.command("n");
      const record = readSolutions(reply.stdout).records[0]!; assert.ok(record, reply.stdout);
      const full = await graph(session); await session.command("d"); const diff = await graph(session); await session.command("d");
      const input = request(session, backend, record, previous, ordinal), views = await toolchain.solutionViews(input);
      assert.equal(views.full.dot, full); assert.equal(views.diff.dot, diff);
      assert.equal(views.diff.text, `=== Instance ${ordinal} Begin ===\n\n${dotLabels(diff)[0]}\n--- Instance ${ordinal} End ---\n\n`);
      assert.match(views.full.text, /Item\$[0-9]/); assert.match(views.full.text, /Item\$[0-9]__value -> 2/);
      assert.match(views.full.svg!, /<svg/); assert.match(views.diff.svg!, /<svg/);
      assert.deepEqual(views.association, input.association); assert.deepEqual(views.record, record); assert.deepEqual(views.previous, previous);
      assert.equal(views.ordinal, ordinal); previous = record;
    }
    const saved = await session.command("e");
    const file = /^Saved to (.+\.data)$/m.exec(saved.stdout)?.[1]; assert.ok(file, saved.stdout);
    const savedText = await readFile(path.resolve(await readlink(`/proc/${session.pid}/cwd`), file), "utf8");
    const full = await toolchain.solutionViews(request(session, backend, previous!, null, 1));
    if (backend === "choco") {
      assert.match(savedText, /Item\$[0-9] : Base/);
      assert.match(savedText, /Item\$[0-9]__value -> int = 2/);
    } else {
      assert.ok(full.full.text.includes(savedText), "native text includes the saved same-instance text");
    }
  });
}

// [utest->req~solution-render~1]
test("native temporal views retain every state, native Diff and loop edges without splitting the trace", async t => {
  for (const backend of ["alloy", "z3"] as const) {
    const session = (await toolchain.openSession(source('Machine\n  xor mode\n    initial idle\n    active\n  [ mode.idle --> mode.active ]\n'), { backend, tool: "ide", limit: 1, scope: 1, traceLength: 3 })).session!;
    t.after(() => session.terminate()); const reply = await session.started, record = readSolutions(reply.stdout).records[0]!;
    assert.equal(record.kind, "trace");
    const full = await graph(session); await session.command("d"); const diff = await graph(session);
    const view = await toolchain.solutionViews(request(session, backend, record, null, 1));
    assert.equal(view.full.dot, full); assert.equal(view.diff.dot, diff);
    for (const [state, label] of dotLabels(diff).entries()) assert.ok(view.diff.text.includes(`State ${state} ---\n${label}`), view.diff.text);
    const data = JSON.parse(record.json); assert.ok(data.states.length > 1);
    assert.ok(view.full.text.includes(`Loop back to state ${data.loop}`)); assert.match(view.full.dot, /style=dashed, label="loop"/);
    assert.equal((view.full.text.match(/State \d+/g) ?? []).length, data.states.length);
  }
});

// [utest->req~solution-render~1]
test("native view formatting preserves exact typed values and invalid/cancelled requests reject without changing records", async t => {
  const session = (await toolchain.openSession(source('n -> int = 9007199254740993\nr -> real\n[ r * 3 = 1 ]\nx -> decimal = 0.1\nd -> double = 1.0e-1\ns -> string = "<script>alert(1)</script>"\nb -> bv8 = 0xff\n'), { backend: "z3", tool: "ide", limit: 1 })).session!;
  t.after(() => session.terminate()); const started = await session.started, record = readSolutions(started.stdout).records[0]!;
  assert.ok(record, started.stdout + started.stderr); const input = request(session, "z3", record, null, 1), before = structuredClone(input);
  const views = await toolchain.solutionViews(input);
  for (const text of ['9007199254740993', '1/3', '0.1', '<script>alert(1)</script>', '0xff']) assert.ok(views.full.text.includes(text), text);
  assert.equal(views.full.dot, await graph(session)); assert.deepEqual(input, before);
  await assert.rejects(toolchain.solutionViews({ ...input, record: { ...record, json: record.json + ' trailing' } }), /JSON/);
  await assert.rejects(toolchain.solutionViews({ ...input, declarations: { declarations: [], error: 'missing' } }), /metadata unavailable/);
  await assert.rejects(toolchain.solutionViews({ ...input, ordinal: 0 }), /Invalid captured/);
  await assert.rejects(toolchain.solutionViews({ ...input, ordinal: 2 }), /immediate predecessor/);
  const enormous = { ...record, json: record.json.replace(/"value":0\.1(?=,)/u, '"value":1e1000001') };
  assert.notEqual(enormous.json, record.json);
  await assert.rejects(toolchain.solutionViews({ ...input, record: enormous }), /Decimal text expansion/);
  const zero = { ...record, json: record.json.replace(/"value":0\.1(?=,)/u, '"value":0e1000000') };
  assert.notEqual(zero.json, record.json);
  assert.match((await toolchain.solutionViews({ ...input, record: zero })).full.text, / -> 0\.0/);
  await assert.rejects(toolchain.solutionViews(input, { signal: AbortSignal.abort() }), /cancelled/);
  assert.equal((await session.command("n")).end, "ready"); assert.deepEqual(input, before);
});

// [utest->req~solution-render~1]
test("native view bridge stops aggregate UTF-8 output before exceeding its file budget", async t => {
  const directory = await mkdtemp(path.join(tmpdir(), "clafer-view-limit-test-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const input = path.join(directory, "input.bin"), output = path.join(directory, "views.bin");
  const chunks: Buffer[] = [];
  const int = (n: number) => { const bytes = Buffer.alloc(4); bytes.writeInt32BE(n); chunks.push(bytes); };
  const byte = (n: number) => chunks.push(Buffer.from([n]));
  const text = (s: string) => { const bytes = Buffer.from(s); int(bytes.length); chunks.push(bytes); };
  int(1); byte(1); int(1); int(1); text("value"); text("value"); byte(0);
  byte(0); int(-1); int(1); int(1); text("value$0"); text("value"); byte(5);
  text("é".repeat(2 * 1024 * 1024)); int(0);
  await writeFile(input, Buffer.concat(chunks));
  const result = await runProcess("java", ["-Xmx256m", "-cp", [path.resolve("dist/native"), installationFromRoot(root!).compilerJar].join(path.delimiter),
    "org.clafer.workbench.WorkbenchSolutionViews", input, output], { cwd: directory, timeoutMs: 15_000 });
  assert.equal(result.end, "exited"); assert.notEqual(result.code, 0);
  assert.match(result.stderr, /Native solution views exceed 16 MiB/);
  const bytes = (await stat(output)).size;
  assert.ok(bytes > 4 * 1024 * 1024, "exercise cumulative artifacts, not a single oversized field");
  assert.ok(bytes <= 16 * 1024 * 1024, "temporary output never exceeds the byte budget");
});

// [utest->req~solution-render~1]
test("static Diff preserves anonymous concrete paths while identical instances report no changes, and failed previews keep exact views", async t => {
  const session = (await toolchain.openSession(source('Item 2\n  value -> int = 2\n'), { backend: "choco", tool: "ide", limit: 1, scope: 2 })).session!;
  t.after(() => session.terminate()); const record = readSolutions((await session.started).stdout).records[0]!;
  const same = await toolchain.solutionViews(request(session, "choco", record, record, 2));
  assert.match(same.diff.text, /\(no changes\)/); assert.match(same.diff.dot, /\(no changes\)/);
  const renumbered = { ...record, json: record.json.replace(/\$([0-9]+)/gu, (_, n: string) => `$${Number(n) + 10}`) };
  const input = request(session, "choco", renumbered, record, 2), rendered = await toolchain.solutionViews(input);
  assert.doesNotMatch(rendered.diff.text, /\(no changes\)/); assert.match(rendered.diff.text, /- Item\$1/); assert.match(rendered.diff.text, /\+ Item\$11/);
  assert.match(rendered.full.text, /Item\$1[0-9]/);
  const trace: SolutionRecord = { kind: "trace", json: `{"states":[${record.json},${renumbered.json}],"loop":0}` };
  const temporal = await toolchain.solutionViews(request(session, "choco", trace, null, 1));
  assert.doesNotMatch(temporal.diff.text, /\(no changes\)/); assert.match(temporal.diff.text, /- Item/); assert.match(temporal.diff.text, /\+ Item/);
  const originalPath = process.env.PATH;
  try {
    // Keep the native Java executable available while deliberately removing Graphviz.
    process.env.PATH = "";
    const noPreview = await renderSolution({ ...installationFromRoot(root!), java: path.join(process.env.JAVA_HOME!, "bin/java") }, input);
    assert.equal(noPreview.full.svg, null); assert.equal(noPreview.diff.svg, null);
    assert.match(noPreview.diff.previewError!, /Graph preview unavailable/);
    assert.equal(noPreview.full.text, rendered.full.text); assert.equal(noPreview.diff.dot, rendered.diff.dot);
  } finally { process.env.PATH = originalPath; }
});
