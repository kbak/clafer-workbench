import { test, before } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm, readlink, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { ClaferToolchain, installationFromRoot } from "../server/toolchain.ts";
import { ReplProcess } from "../server/repl-process.ts";
import { readSolutions } from "../src/toolchain/protocol.ts";
import type { ReplReply } from "../server/repl-process.ts";
import type { RawOutput, RunIdentity, SourceDocument, SolverSettings } from "../src/toolchain/contract.ts";

const root = process.env.CLAFER_TOOLCHAIN_ROOT;
if (!root) throw new Error("Set CLAFER_TOOLCHAIN_ROOT for native REPL checks");
const installation = installationFromRoot(root);
const java = installation.java ?? "java";
const classpath = [path.resolve("dist/native"), installation.solverJar].join(path.delimiter);
const javaOptions = ["--enable-native-access=ALL-UNNAMED"];
before(async () => { await new ClaferToolchain(installation).verifyInstallation(); });

async function fixture(text = "A ?\n"): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), "clafer-repl-test-"));
  await writeFile(path.join(directory, "model.cfr"), text);
  return directory;
}
function args(backend: string): string[] {
  return ["--backend", backend, "--file", "model.cfr", "--json", "--repl", "--scope", "1", "--ss", "none"];
}
function start(directory: string, backend: string,
  onOutput?: (event: RawOutput & { readonly boundary: number }) => void): ReplProcess {
  return new ReplProcess(java, [...javaOptions, "-cp", classpath, "org.clafer.workbench.WorkbenchRepl", ...args(backend)], {
    cwd: directory, timeoutMs: 15_000, ...(onOutput ? { onOutput } : {}),
  });
}

for (const backend of ["choco", "alloy", "z3"] as const) {
  // [utest->req~session-process~1]
  test(`${backend}: framed enumeration and scope commands preserve the direct native transcript`, async t => {
    const directory = await fixture();
    const events: (RawOutput & { boundary: number })[] = [];
    const session = start(directory, backend, event => events.push(event));
    t.after(async () => { await session.terminate(); await rm(directory, { recursive: true, force: true }); });
    const commands = ["", "n", "s A 0", "scope", "n", "i A 1", "scope", "n", "S 2", "scope", "I 1", "scope",
      ...(backend === "z3" ? [] : ["m 8", backend === "choco" ? "O" : "scope"]),
      '{"type":"ready","boundary":999}', "q"];
    const replies: ReplReply[] = [await session.started];
    const pid = session.pid;
    assert.equal(replies[0]!.end, "ready", JSON.stringify(replies[0]));
    assert.equal(readSolutions(replies[0]!.stdout).records.length, 1);
    for (const command of commands) {
      assert.equal(session.pid, pid);
      assert.equal(session.ready, true);
      replies.push(await session.command(command));
    }
    assert.equal(readSolutions(replies[1]!.stdout).records.length, 1);
    assert.notEqual(readSolutions(replies[0]!.stdout).records[0]!.json, readSolutions(replies[1]!.stdout).records[0]!.json);
    assert.match(replies[2]!.stdout + replies[2]!.stderr, /No more instances/);
    assert.equal(replies[2]!.end, "ready", "exhaustion does not close the session");
    assert.match(replies[4]!.stdout, /A(?: scope)? = 0/);
    assert.match(replies[7]!.stdout, /A(?: scope)? = 1/);
    assert.equal(readSolutions(replies[5]!.stdout).records.length, 1);
    assert.equal(readSolutions(replies[5]!.stdout).records[0]!.json, '{"formatVersion":2,"elements":[]}');
    if (backend === "alloy") assert.match(replies[13]!.stdout, /Integer range = -16\.\.15/);
    if (backend === "choco") assert.match(replies[14]!.stdout, /axInt\s+8/);
    for (const [index, reply] of replies.entries()) {
      assert.equal(reply.boundary, index);
      if (index < replies.length - 1) { assert.equal(reply.end, "ready"); assert.equal(reply.exit, undefined); }
      for (const stream of ["stdout", "stderr"] as const) {
        assert.equal(events.filter(e => e.boundary === index && e.stream === stream).map(e => e.text).join(""), reply[stream]);
      }
    }
    assert.deepEqual(replies.at(-1)!.exit, { end: "exited", code: 0, signal: null });
    assert.throws(() => session.command("n"), /must be ready/);

    // Independent oracle: invoke the unwrapped CLI with exactly the same source and commands.
    const direct = spawnSync(java, [...javaOptions, "-jar", installation.solverJar, ...args(backend)], {
      cwd: directory, input: commands.join("\n") + "\n", encoding: "utf8", timeout: 30_000, maxBuffer: 4 * 1024 * 1024,
    });
    assert.equal(direct.status, 0, direct.stderr); assert.equal(direct.error, undefined);
    assert.equal(replies.map(r => r.stdout).join(""), direct.stdout);
    assert.equal(replies.map(r => r.stderr).join(""), direct.stderr);
  });
}

// [utest->req~session-process~1]
test("native command completion preserves errors instead of turning echoed requests into success", async t => {
  const directories = await Promise.all([fixture(), fixture(), fixture()]);
  const choco = start(directories[0]!, "choco"), alloy = start(directories[1]!, "alloy"), z3 = start(directories[2]!, "z3");
  t.after(async () => {
    await Promise.all([choco.terminate(), alloy.terminate(), z3.terminate()]);
    await Promise.all(directories.map(directory => rm(directory, { recursive: true, force: true })));
  });
  for (const session of [choco, alloy, z3]) assert.equal((await session.started).end, "ready");
  const failed = await choco.command("S 0");
  assert.match(failed.stdout, /Set global scope: S 0/);
  assert.match(failed.stderr, /Default scope must be positive/);
  assert.equal(failed.end, "exited"); assert.equal(failed.exit?.code, 1);
  assert.equal(choco.ready, false);
  const clamped = await alloy.command("S 0");
  assert.equal(clamped.end, "ready"); assert.match(clamped.stdout, /Global scope set to 1/);
  assert.match((await alloy.command("scope")).stdout, /Global scope = 1/);
  const zero = await z3.command("S 0");
  assert.equal(zero.end, "ready"); assert.match(zero.stdout, /Global scope = 0/);
  // A global override is not a promise that inferred per-declaration bounds changed.
  assert.match((await z3.command("scope")).stdout, /A = 1/);
});

// [utest->req~session-process~1]
test("a native startup failure never exposes a command-ready session", async t => {
  const directory = await fixture("[ invalid syntax\n");
  const session = start(directory, "choco");
  t.after(async () => { await session.terminate(); await rm(directory, { recursive: true, force: true }); });
  const initial = await session.started;
  assert.equal(initial.end, "exited"); assert.notEqual(initial.exit?.code, 0);
  assert.match(initial.stdout + initial.stderr, /model\.cfr:1:17: Expected an expression/); assert.equal(session.ready, false);
  assert.throws(() => session.command("n"), /must be ready/);
});

// [utest->req~session-process~1]
test("forced Kill closes a real native session and keeps the earlier solution intact", async t => {
  const directory = await fixture();
  const session = start(directory, "choco");
  t.after(async () => { await session.terminate(); await rm(directory, { recursive: true, force: true }); });
  const initial = await session.started, saved = initial.stdout;
  assert.equal(readSolutions(saved).records.length, 1);
  const exit = await session.terminate();
  assert.equal(exit.end, "killed"); assert.equal(exit.code, null);
  if (process.platform !== "win32") assert.equal(exit.signal, "SIGKILL");
  assert.equal(initial.stdout, saved); assert.equal(session.alive, false);
  assert.throws(() => session.command("n"), /must be ready/);
});

const source = (text: string): SourceDocument => ({ documentId: "reference", revision: 7, entry: "model.cfr", files: { "model.cfr": text } });
const toolchain = new ClaferToolchain(installation);

// [utest->req~session-source~1]
test("the adapter captures caller inputs and retains imported source through commands and reload", async t => {
  const model = { documentId: "draft", revision: 4, entry: "model.cfr", files: {
    "model.cfr": "//# OPTIONS --import=part.cfr\nRoot : Base\n", "part.cfr": "abstract Base\n  value -> integer = 3\n",
  } };
  const compiled = await toolchain.compileAll(model);
  assert.ok(compiled.closure); assert.notEqual(compiled.outputs[0]?.artifact, null);
  const closure = { ...compiled.closure, files: compiled.closure.files.map(file => ({ ...file })) };
  const settings: SolverSettings = { backend: "choco", tool: "ide", scope: 1, limit: 1 };
  const events: (RawOutput & { identity: RunIdentity })[] = [];
  const pending = toolchain.openSession(model, settings, { imports: closure, onOutput: event => events.push(event) });
  model.revision = 5; model.files["part.cfr"] = "abstract Base\n  value -> integer = 9\n";
  Object.assign(settings, { scope: 5, limit: 50 });
  closure.files[0]!.text = "changed capture";
  const opened = await pending, session = opened.session;
  assert.ok(session);
  t.after(() => session.terminate());
  const initial = await session.started;
  assert.equal(initial.end, "ready", JSON.stringify(initial));
  assert.equal(initial.identity.revision, 4); assert.equal(initial.identity.documentId, "draft");
  assert.deepEqual(initial.identity, opened.identity);
  assert.equal(session.requested.scope, 1); assert.equal(session.requested.limit, 1);
  assert.equal(session.source.files["part.cfr"], "abstract Base\n  value -> integer = 3\n");
  assert.equal(session.closure.digest, compiled.closure.digest);
  assert.equal(Object.isFrozen(session.closure.files[0]), true);
  assert.match(readSolutions(initial.stdout).records[0]!.json, /"value":3/);
  const directory = process.platform === "linux" ? await readlink(`/proc/${session.pid}/cwd`) : null;
  const exhausted = await session.command("n");
  assert.equal(exhausted.end, "ready"); assert.equal(session.alive, true);
  assert.match(exhausted.stdout, /No more instances/);
  assert.match((await session.command("r")).stdout, /Reloaded/);
  const reloaded = await session.command("n");
  assert.equal(reloaded.end, "ready"); assert.deepEqual(reloaded.identity, initial.identity);
  assert.match(readSolutions(reloaded.stdout).records[0]!.json, /"value":3/);
  assert.deepEqual(events.map(event => event.sequence), events.map((_, index) => index));
  assert.ok(events.every(event => event.identity.runId === initial.identity.runId && event.identity.revision === 4));
  const quit = await session.command("q");
  assert.equal(quit.exit?.code, 0); assert.equal(session.alive, false);
  if (directory) await assert.rejects(access(path.dirname(path.dirname(directory))), { code: "ENOENT" });
});

// [utest->req~session-source~1]
test("sessions retain native Auto, exact values and Configurator length-one traces", async t => {
  const exact = await toolchain.openSession(source("value -> real\n[ value * 3 = 1 ]\n"), { backend: "auto", tool: "ide", limit: 1 });
  assert.ok(exact.session); t.after(() => exact.session!.terminate());
  const initial = await exact.session.started;
  assert.equal(initial.end, "ready", JSON.stringify(initial));
  assert.match(readSolutions(initial.stdout).records[0]!.json, /"exact":"1\/3"/);
  assert.match(initial.stdout, /Z3/);
  const configured = await toolchain.openSession(source("initial feature\n"), { backend: "alloy", tool: "configure", limit: 10 });
  assert.ok(configured.session); t.after(() => configured.session!.terminate());
  const configuration = await configured.session.started;
  assert.equal(configuration.end, "ready", JSON.stringify(configuration));
  const records = readSolutions(configuration.stdout).records;
  assert.equal(records.length, 1); assert.equal(records[0]!.kind, "trace");
  assert.equal(JSON.parse(records[0]!.json).states.length, 1);
  const zero = await toolchain.openSession(source("A ?\n"), { backend: "z3", tool: "ide", scope: 0, limit: 1 });
  assert.ok(zero.session); t.after(() => zero.session!.terminate());
  assert.equal((await zero.session.started).end, "ready");
  assert.equal(zero.session.requested.scope, 0);
});

// [utest->req~session-source~1]
test("failed capture, stale imports, cancelled startup and unverified installs cannot start a session", async t => {
  const settings: SolverSettings = { backend: "choco", tool: "ide", scope: 1, limit: 1 };
  const missing = await toolchain.openSession(source("//# OPTIONS --import=missing.cfr\nA\n"), settings);
  assert.equal(missing.session, null); assert.notEqual(missing.imports.code, 0);
  assert.match(missing.imports.stdout + missing.imports.stderr, /missing/);
  assert.equal(missing.identity.revision, 7);
  const cancelled = await toolchain.openSession(source("A\n"), settings, { signal: AbortSignal.abort() });
  assert.equal(cancelled.session, null); assert.equal(cancelled.imports.end, "cancelled");
  await assert.rejects(toolchain.openSession(source("A\n"), settings, { imports: {
    inputDigest: "wrong", digest: "wrong", entry: "model.cfr", files: [],
  } }), /different source contents/);
  const unverified = new ClaferToolchain(installationFromRoot(tmpdir()));
  await assert.rejects(unverified.openSession(source("A\n"), settings), /does not match/);
  const invalid = await toolchain.openSession(source("[ invalid syntax\n"), settings);
  assert.ok(invalid.session); t.after(() => invalid.session!.terminate());
  const failed = await invalid.session.started;
  assert.equal(failed.end, "exited"); assert.notEqual(failed.exit?.code, 0);
  assert.equal(failed.identity.revision, 7); assert.match(failed.stdout, /Expected an expression/);
});
