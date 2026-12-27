import { ResultDataset } from "../src/results/store.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm, chmod } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { ClaferToolchain, installationFromRoot } from "../server/toolchain.ts";
import { inspectSessionBounds, prepareTransferredSession, transferSettings, transferOptions } from "../server/session-transfer.ts";
import type { NativeSession } from "../server/native-session.ts";
import { ReplProcess } from "../server/repl-process.ts";
import { effectiveBounds, sessionSolutions } from "../src/sessions/protocol.ts";

const root = process.env.CLAFER_TOOLCHAIN_ROOT;
if (!root) throw new Error("Scope-transfer checks require the pinned native toolchain");
const installation = installationFromRoot(root), client = new ClaferToolchain(installation);
const source = (text: string, revision = 0) => ({ documentId: "transfer", revision, entry: "model.cfr", files: { "model.cfr": text } });
const uid = (session: NativeSession, path: string[]) => session.declarations.declarations.find(d => JSON.stringify(d.path) === JSON.stringify(path))!.uid;
const original = "Left\n  item *\nRight\na__b ?\na\n  b ?\nRemoved ?\n";
const updated = "Extra ?\nRight\n  item *\nLeft\n  item *\na\n  b ?\na__b ?\n";

for (const backend of ["choco", "alloy", "z3"] as const) {
  // [utest->req~session-declarations~1]
  // [utest->req~session-scope-transfer~1]
  test(`${backend}: new UID mapping preserves the intended scopes, native integers, old session and exact records`, async t => {
    const old = (await client.openSession(source(original), { backend, tool: "ide", scope: 2, scopeStrategy: "simple", limit: 1 })).session!;
    t.after(() => old.terminate());
    const startup = await old.started;
    assert.equal(startup.end, "ready"); assert.equal(old.declarations.error, null);
    await old.command(`s ${uid(old, ["Left", "item"])} 4`);
    await old.command(`s ${uid(old, ["a__b"])} 0`);
    await old.command(`s ${uid(old, ["a", "b"])} 2`);
    if (backend !== "z3") await old.command("m 8");
    const before = await inspectSessionBounds(old, backend);
    const seed = { session: old, startup, bounds: before, runtimeMaxInt: backend === "choco" ? 8 : null };
    const settings = transferSettings(seed, { scopeStrategy: "simple" }, 3);
    const output: string[] = [];
    const next = (await client.openSession(source(updated, 1), settings, { ...transferOptions(seed), onOutput: e => output.push(e.text) })).session!;
    t.after(() => next.terminate());
    const prepared = await prepareTransferredSession(seed, next);
    assert.notEqual(uid(old, ["Left", "item"]), uid(next, ["Left", "item"]), "the fixture must change the native UID");
    assert.equal(prepared.bounds.named[uid(next, ["Left", "item"])], 4);
    assert.equal(prepared.bounds.named[uid(next, ["a__b"])], backend === "alloy" ? 2 : 0);
    assert.equal(prepared.bounds.named[uid(next, ["a", "b"])], 2, "joined path collisions must remain distinct");
    assert.equal(prepared.bounds.named[uid(next, ["Right", "item"])], backend === "alloy" ? 2 : 1);
    assert.equal(prepared.bounds.defaultScope, 2);
    assert.deepEqual(prepared.bounds.integers, before.integers); assert.equal(prepared.integerChange, null);
    assert.ok(prepared.mapping.omitted.some(m => m.declaration?.path[0] === "Removed" && m.reason === "removed-or-changed-kind"));
    assert.deepEqual(prepared.mapping.added.map(d => d.path), [["Extra"], ["Right", "item"]]);
    assert.equal(prepared.outcome, "instances"); assert.equal(prepared.records.length, 1);
    assert.ok(prepared.first.boundary > 0, "the returned record must follow scope restoration");
    assert.ok(output.join("").includes(prepared.records[0]!.json), "records retain exact native text");
    assert.deepEqual(await inspectSessionBounds(old, backend), before);
    assert.equal(sessionSolutions(await old.command("n"), 0).outcome, "instances", "preparing a replacement must leave the old solver usable");
    assert.equal(old.identity.revision, 0); assert.equal(next.identity.revision, 1);
    assert.equal(next.source.files["model.cfr"], updated);
    assert.ok(Object.isFrozen(next.declarations.declarations[0]!.path));

    // Independent native oracle: hand-written expected scope assignments, no
    // matching code or adapter-generated sidecar. Compare the direct CLI bounds.
    const directory = await mkdtemp(path.join(tmpdir(), "clafer-transfer-oracle-"));
    t.after(() => rm(directory, { recursive: true, force: true }));
    await writeFile(path.join(directory, "model.cfr"), updated);
    await writeFile(path.join(directory, "model.cfr-scope"), JSON.stringify([
      { lpqName: "Left__item", scope: 4 }, { lpqName: "a__b", scope: backend === "alloy" ? 2 : 0 }, { lpqName: "b", scope: 2 },
      ...(backend === "alloy" ? [{ lpqName: "", scope: 2 }] : [{ defaultScope: 2 }]),
    ]));
    const direct = spawnSync(installation.java ?? "java", ["--enable-native-access=ALL-UNNAMED", "-jar", installation.solverJar,
      "--backend", backend, "--file", "model.cfr", "--json", "--repl", "--scope", "2", "--ss", "simple",
      ...(backend === "z3" ? [] : ["--maxint", backend === "alloy" ? "15" : "8", "--minint", backend === "alloy" ? "-16" : "-9"])],
    { cwd: directory, input: `${backend === "alloy" ? "loadScopes" : "r"}\nscope\n${backend === "choco" ? "O" : backend === "alloy" ? "c" : "saveScopes"}\nn\nq\n`, encoding: "utf8", timeout: 30_000, maxBuffer: 4 * 1024 * 1024 });
    assert.equal(direct.status, 0, direct.stderr);
    for (const [name, value] of [["Left__item", 4], ["a__b", backend === "alloy" ? 2 : 0], ["b", 2]] as const) {
      assert.ok(direct.stdout.includes(`${name}${backend === "z3" ? "" : " scope"} = ${value}`), direct.stdout);
    }
  });
}

// [utest->req~session-scope-transfer~1]
test("failed retained scopes leave the old Choco process usable, while Z3 can report bounded infeasibility", async t => {
  for (const backend of ["choco", "z3"] as const) {
    const old = (await client.openSession(source("A *\n"), { backend, tool: "ide", scope: 3, limit: 1 })).session!;
    t.after(() => old.terminate()); const startup = await old.started;
    await old.command("s A 0");
    const seed = { session: old, startup, bounds: await inspectSessionBounds(old, backend), runtimeMaxInt: null };
    const next = (await client.openSession(source("A 2\n", 1), transferSettings(seed, {}, 1), transferOptions(seed))).session!;
    t.after(() => next.terminate());
    if (backend === "choco") await assert.rejects(prepareTransferredSession(seed, next), /restoration failed/);
    else {
      const result = await prepareTransferredSession(seed, next);
      assert.equal(result.outcome, "infeasible-within-bounds"); assert.deepEqual(result.records, []);
    }
    assert.equal((await old.command("n")).end, "ready"); assert.equal(old.ready, true);
    assert.equal((await inspectSessionBounds(old, backend)).named.A, 0);
  }
});

// [utest->req~session-declarations~1]
// [utest->req~session-scope-transfer~1]
test("metadata uses the captured import closure, and inspection failure does not replace native startup diagnostics", async t => {
  const input = { ...source("//# OPTIONS --import=part.cfr\nItem : Shared\n"), files: { "model.cfr": "//# OPTIONS --import=part.cfr\nItem : Shared\n", "part.cfr": "abstract Shared\n  value ?\n" } };
  const compiled = await client.compileAll(input);
  assert.ok(compiled.closure);
  const opened = await client.openSession(input, { backend: "choco", tool: "ide", limit: 1 }, { imports: compiled.closure! });
  const session = opened.session!; t.after(() => session.terminate());
  input.files["part.cfr"] = "abstract Changed\n";
  assert.equal((await session.started).end, "ready");
  assert.deepEqual(session.declarations.declarations.find(d => d.abstract)!.path, ["Shared"]);
  assert.ok(session.declarations.declarations.some(d => JSON.stringify(d.path) === '["Shared","value"]'));
  assert.deepEqual(session.closure, compiled.closure);
  const bad = (await client.openSession(source("A\n  [ missing ]\n"), { backend: "choco", tool: "ide", limit: 1 })).session!;
  t.after(() => bad.terminate());
  assert.match(bad.declarations.error!, /missing/); assert.deepEqual(bad.declarations.declarations, []);
  const failed = await bad.started;
  assert.notEqual(failed.end, "ready"); assert.match(failed.stdout + failed.stderr, /missing/);
});

// [utest->req~session-scope-transfer~1]
test("integer retention uses acknowledged requests and rejects foreign or mismatched candidates", async t => {
  const old = (await client.openSession(source("A ?\n"), { backend: "auto", tool: "ide", minInt: -3, scope: 1, limit: 1 })).session!;
  t.after(() => old.terminate()); const startup = await old.started;
  const seed = { session: old, startup, bounds: await inspectSessionBounds(old, "choco"), runtimeMaxInt: null };
  const retained = transferSettings(seed, { scopeStrategy: "none" }, 2);
  assert.equal(retained.backend, "choco"); assert.equal(retained.minInt, -3); assert.equal(retained.maxInt, undefined, "an unreported integer endpoint is not invented");
  assert.throws(() => transferSettings({ ...seed, runtimeMaxInt: 8 }, {}, 1), /no matching native acknowledgement/);
  assert.throws(() => transferSettings({ ...seed, startup: { ...startup, identity: { ...startup.identity, runId: "other" } } }, {}, 1), /another session/);
  await assert.rejects(prepareTransferredSession(seed, old), /separate candidate/);
  const next = (await client.openSession(source("A ?\n", 1), { ...retained, minInt: -100 })).session!;
  t.after(() => next.terminate());
  await assert.rejects(prepareTransferredSession(seed, next), /retained settings/);
  assert.equal(old.ready, true);
});

// [utest->req~session-scope-transfer~1]
test("Auto integer-range fallback retains its native domain when the new model would otherwise choose Choco", async t => {
  // Source-backed regression from native AutoIntegerRangeTest: large intermediate
  // sums force Auto's Choco-range fallback even though x itself is only 1 or 2.
  const text = "x -> integer\n[ x in 1, 2 ]\n[ " + Array(22).fill("x.dref").join(" + ") + " >= 0 ]\n";
  const old = (await client.openSession(source(text), { backend: "auto", tool: "ide", scope: 1, maxInt: 100000000, limit: 1 })).session!;
  t.after(() => old.terminate()); const startup = await old.started;
  assert.equal(startup.end, "ready"); assert.match(startup.stderr, /Falling back to Z3/);
  await old.command("S 0");
  const seed = { session: old, startup, bounds: await inspectSessionBounds(old, "z3"), runtimeMaxInt: null };
  assert.equal(seed.bounds.defaultScope, 0);
  const settings = transferSettings(seed, {}, 1), options = transferOptions(seed);
  assert.equal(options.retainedZ3Domain, "choco-range"); assert.equal(settings.backend, "auto");
  const next = (await client.openSession(source("x -> integer\n[ x in 1, 2 ]\n", 1), settings, options)).session!;
  t.after(() => next.terminate());
  const result = await prepareTransferredSession(seed, next);
  assert.equal(result.backend, "z3"); assert.equal(result.bounds.defaultScope, 0); assert.equal(result.outcome, "instances");
  assert.equal(next.z3Domain, "choco-range"); assert.equal(old.ready, true);
  const nextSeed = { session: next, startup: await next.started, bounds: result.bounds, runtimeMaxInt: null };
  assert.deepEqual(transferOptions(nextSeed), options, "successive reloads retain the same dispatch policy");
});

// [utest->req~session-scope-transfer~1]
test("Alloy restoration agrees with native reload when a retained child acquires a new abstract super", async t => {
  const text = "B *\n", changed = "abstract New\nB : New *\n";
  const old = (await client.openSession(source(text), { backend: "alloy", tool: "ide", scope: 1, scopeStrategy: "none", limit: 1 })).session!;
  t.after(() => old.terminate()); const startup = await old.started;
  await old.command("s B 4");
  const seed = { session: old, startup, bounds: await inspectSessionBounds(old, "alloy"), runtimeMaxInt: null };
  const next = (await client.openSession(source(changed, 1), transferSettings(seed, {}, 1))).session!;
  t.after(() => next.terminate());
  const prepared = await prepareTransferredSession(seed, next);
  const directory = await mkdtemp(path.join(tmpdir(), "clafer-alloy-reload-oracle-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await writeFile(path.join(directory, "model.cfr"), text);
  const oracle = new ReplProcess(installation.java ?? "java", ["--enable-native-access=ALL-UNNAMED", "-cp",
    [path.resolve("dist/native"), installation.solverJar].join(path.delimiter), "org.clafer.workbench.WorkbenchRepl",
    "--backend", "alloy", "--file", "model.cfr", "--json", "--repl", "--scope", "1", "--ss", "none"], { cwd: directory });
  t.after(() => oracle.terminate());
  assert.equal((await oracle.started).end, "ready");
  await oracle.command("s B 4");
  await writeFile(path.join(directory, "model.cfr"), changed);
  assert.equal((await oracle.command("r")).end, "ready");
  const scopes = await oracle.command("scope"), integers = await oracle.command("c");
  const direct = effectiveBounds("alloy", scopes.stdout, integers.stdout);
  assert.equal(direct.named.B, 4);
  assert.equal(direct.named.New, 1, "native reload does not raise the newly added abstract to the retained child scope");
  assert.deepEqual(prepared.bounds, direct);
  assert.equal(prepared.bounds.named.New, 1);
});

// [utest->req~session-declarations~1]
test("a failed metadata subprocess still allows a supported native session and exposes its failure", async t => {
  const directory = await mkdtemp(path.join(tmpdir(), "clafer-metadata-failure-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const wrapper = path.join(directory, "java.mjs");
  await writeFile(wrapper, `#!/usr/bin/env node\nimport {spawnSync} from 'node:child_process';
if (process.argv.includes('org.clafer.frontend.WorkbenchDeclarations')) { process.stderr.write('Metadata fixture unavailable\\n'); process.exit(7); }
const result=spawnSync('java',process.argv.slice(2),{stdio:'inherit'});process.exit(result.status ?? 1);\n`);
  await chmod(wrapper, 0o700);
  const toolchain = new ClaferToolchain({ ...installation, java: wrapper });
  const output: string[] = [];
  const session = (await toolchain.openSession(source("A ?\n"), { backend: "choco", tool: "ide", limit: 1 }, { onOutput: event => output.push(event.text) })).session!;
  t.after(() => session.terminate());
  assert.equal((await session.started).end, "ready");
  assert.match(session.declarations.error!, /Metadata fixture unavailable/);
  assert.deepEqual(session.declarations.declarations, []);
  assert.match(output.join(""), /Metadata fixture unavailable/);
  assert.equal((await inspectSessionBounds(session, "choco")).named.A, 1);
  assert.equal(sessionSolutions(await session.command("n"), 1).outcome, "instances");
});

// [utest->req~session-declarations~1]
// [utest->req~result-schema~1]
test("native semantic paths include relocated abstract declarations rather than guessed lexical indentation", async t => {
  const session = (await client.openSession(source("abstract A\n  abstract B\n    c\nabstract D : A.B\nE : A\n  f : D\n"), { backend: "choco", tool: "ide", limit: 1 })).session!;
  t.after(() => session.terminate());
  const startup = await session.started; assert.equal(startup.end, "ready");
  assert.equal(session.declarations.error, null);
  assert.deepEqual(session.declarations.declarations.find(d => d.uid === "D"), { uid: "D", path: ["A", "D"], abstract: true,
    shape: { parent: "A", super: "B", cardinality: { min: 0, max: -1 }, groupCardinality: { min: 0, max: -1, keyword: false }, reference: null, wireReference: null } });
  assert.deepEqual(session.declarations.declarations.find(d => d.uid === "c")!.path, ["A", "B", "c"]);
  const association = { identity: session.identity, closureDigest: session.closure.digest };
  const data = new ResultDataset(association, session.declarations);
  const records = data.append(association, sessionSolutions(startup, 0).records);
  assert.equal(records[0]!.states[0]!.occurrences(["E", "f", "c"]).length, 1);
});

// [utest->req~session-scope-transfer~1]
test("an inconclusive diagnostic from a closed candidate cannot acknowledge successful preparation", async t => {
  const old = (await client.openSession(source("A ?\n"), { backend: "z3", tool: "ide", scope: 1, limit: 1 })).session!;
  t.after(() => old.terminate()); const startup = await old.started;
  const seed = { session: old, startup, bounds: await inspectSessionBounds(old, "z3"), runtimeMaxInt: null };
  const next = (await client.openSession(source("A ?\n", 1), transferSettings(seed, {}, 1), transferOptions(seed))).session!;
  t.after(() => next.terminate());
  const command = next.command.bind(next);
  // Inject the closed/inconclusive combination the native classifier preserves;
  // actually close the candidate so its lifetime agrees with the returned reply.
  next.command = async line => line === "n" ? { ...await command("q"), stdout: "", stderr: "Z3 search is inconclusive: UNKNOWN" } : command(line);
  await assert.rejects(prepareTransferredSession(seed, next), /Replacement search inconclusive/);
  assert.equal(next.alive, false); assert.equal(old.ready, true);
  assert.equal((await old.command("n")).end, "ready");
});
