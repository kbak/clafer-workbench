import { unzipSync, strFromU8 } from "fflate";
import { encodeBundle, readFolder, MANIFEST } from "../src/shell/source-bundle.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { TOOLCHAIN } from "../src/toolchain/contract.ts";
import type { RunIdentity } from "../src/toolchain/contract.ts";
import { Workspace } from "../src/workspace/workspace.ts";
import type { Operation, OperationResult, SourceContent, Target } from "../src/workspace/workspace.ts";
import { executeOperation } from "../src/workspace/operations.ts";
import type { AnalysisClient } from "../src/workspace/operations.ts";

const source = (text: string): SourceContent => ({ title: "Test", entry: "model.cfr", files: { "model.cfr": text } });
const text = (w: Workspace, target?: Target) => w.document(target)!.source.files["model.cfr"];
const identity = (operation: Operation, runId = "native-run"): RunIdentity => ({ runId, documentId: operation.source.documentId,
  revision: operation.source.revision, sourceDigest: "captured-bundle", toolchainRevision: TOOLCHAIN.revision });
const result = (operation: Operation, runId = "native-run"): OperationResult => {
  const process = { end: "exited" as const, code: 0, signal: null, stdout: "raw", stderr: "" };
  return operation.kind === "compile"
    ? { kind: "compile", value: { identity: identity(operation, runId), format: operation.format, artifact: "compiler output", requested: operation.compiler, artifacts: [], diagnostics: [], process } }
    : { kind: "solve", value: { identity: identity(operation, runId), requested: operation.settings,
      observedBackend: "choco", records: [{ kind: "instance", json: '{"elements":[]}' }], outcome: { kind: "limited", count: 1 }, process } };
};
function loadReference(w: Workspace, content = "Reference\n"): void {
  const proposal = w.proposeOpen(source(content), { tool: w.active.tool, slot: "reference" });
  assert.equal(w.open(proposal.id, true), "opened");
}

// [utest->req~workspace-state~1]
test("Draft, Reference and each tool retain independent histories, positions and settings", () => {
  const w = new Workspace(source("Draft\n"));
  w.editFile("model.cfr", "Edited draft\n");
  const draftId = w.document()!.source.documentId;
  w.setEditorView("model.cfr", { anchor: 1, head: 4, scrollTop: 30, scrollLeft: 0 });
  w.setSettings({ ...w.document()!.settings, scope: 4 });
  loadReference(w);
  w.editFile("model.cfr", "Edited reference\n");
  assert.equal(w.undo(), true);
  assert.equal(text(w), "Reference\n");
  assert.equal(w.document()!.settings.scope, 1);
  w.selectTool("configure");
  assert.equal(text(w), "");
  assert.equal(w.document()!.settings.limit, 10);
  w.editFile("model.cfr", "Configuration\n");
  w.selectTool("optimize");
  assert.equal(w.document()!.settings.scope, 25);
  w.selectTool("ide");
  assert.equal(w.active.slot, "reference");
  assert.equal(w.redo(), true);
  assert.equal(text(w), "Edited reference\n");
  w.selectSource("draft");
  assert.equal(text(w), "Edited draft\n");
  assert.equal(w.document()!.source.documentId, draftId);
  assert.equal(w.document()!.settings.scope, 4);
  assert.equal(w.document()!.editorViews["model.cfr"]!.scrollTop, 30);
  assert.equal(w.undo(), true);
  assert.equal(text(w), "Draft\n");
  assert.equal(w.document()!.source.revision, 2);
  assert.equal(w.document()!.dirty, false);
  assert.equal(text(w, { tool: "configure", slot: "draft" }), "Configuration\n");
});

// [utest->req~workspace-state~1]
test("mixed edits and undo/redo preserve every independent document and never reuse revisions", () => {
  const w = new Workspace();
  const targets: Target[] = [];
  for (const tool of ["ide", "configure", "optimize"] as const) {
    w.selectTool(tool);
    loadReference(w, "");
    targets.push({ tool, slot: "draft" }, { tool, slot: "reference" });
  }
  const expected = targets.map(() => ({ history: [""], position: 0, revision: 0 }));
  let seed = 612;
  for (let step = 0; step < 500; step++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const index = seed % targets.length, target = targets[index]!, oracle = expected[index]!;
    const action = (seed >>> 9) % 3;
    if (action === 0) {
      const next = `Node${step}\n`;
      w.editFile("model.cfr", next, target);
      oracle.history.splice(oracle.position + 1);
      oracle.history.push(next); oracle.position++; oracle.revision++;
    } else if (action === 1) {
      const canUndo = oracle.position > 0;
      assert.equal(w.undo(target), canUndo);
      if (canUndo) { oracle.position--; oracle.revision++; }
    } else {
      const canRedo = oracle.position < oracle.history.length - 1;
      assert.equal(w.redo(target), canRedo);
      if (canRedo) { oracle.position++; oracle.revision++; }
    }
    targets.forEach((t, i) => {
      assert.equal(text(w, t), expected[i]!.history[expected[i]!.position]);
      assert.equal(w.document(t)!.source.revision, expected[i]!.revision);
    });
  }
});

// [utest->req~workspace-state~1]
test("saving targets its captured document and does not clear edits made after download starts", () => {
  const w = new Workspace(source("Original\n"));
  w.editFile("model.cfr", "To save\n");
  const save = w.prepareSave();
  w.editFile("model.cfr", "New edit\n");
  loadReference(w);
  assert.equal(w.finishSave(save.id, true), true);
  assert.equal(save.source.files["model.cfr"], "To save\n");
  assert.equal(w.document({ tool: "ide", slot: "draft" })!.dirty, true);
  w.selectSource("draft");
  w.undo();
  assert.equal(w.document()!.dirty, false);
  assert.equal(w.finishSave(save.id, true), false);
  const cancelled = w.prepareSave();
  w.editFile("model.cfr", "Still dirty\n");
  assert.equal(w.finishSave(cancelled.id, false), false);
  assert.equal(w.document()!.dirty, true);
});

// [utest->req~workspace-state~1]
// [utest->req~workspace-operations~1]
test("tabs and refreshed sessions cannot share identities, settings, saves or running operations", () => {
  const a = new Workspace(source("A\n")), b = new Workspace(source("A\n"));
  assert.notEqual(a.sessionId, b.sessionId);
  assert.notEqual(a.document()!.source.documentId, b.document()!.source.documentId);
  const op = a.begin("solve");
  assert.equal(a.shouldWarnBeforeLeaving, true);
  assert.equal(b.shouldWarnBeforeLeaving, false);
  assert.equal(b.cancel(op.ticket), false);
  assert.equal(b.complete(op.ticket, result(op)), false);
  assert.equal(b.finishSave(a.prepareSave().id, true), false);
  assert.equal(a.complete(op.ticket, result(op)), true);
  assert.equal(a.shouldWarnBeforeLeaving, false);
});

// [utest->req~workspace-operations~1]
test("background output and completion stay with the captured source, including after edits", () => {
  const w = new Workspace(source("Draft\n")), op = w.begin("solve");
  w.setSettings({ ...w.document()!.settings, scope: 3 });
  w.editFile("model.cfr", "Later\n");
  loadReference(w);
  w.selectTool("configure");
  assert.equal(w.appendOutput(op.ticket, { identity: identity(op), sequence: 1, stream: "stdout", text: "raw output" }), true);
  assert.equal(w.complete(op.ticket, result(op)), true);
  assert.equal(w.document()!.runs.length, 0);
  const draft = w.document({ tool: "ide", slot: "draft" })!;
  assert.equal(draft.runs[0]!.source.files["model.cfr"], "Draft\n");
  assert.equal(draft.runs[0]!.settings.scope, 1);
  assert.equal(draft.runs[0]!.matchesCurrentSource, false);
  assert.equal(draft.runs[0]!.output[0]!.text, "raw output");
  assert.equal(draft.settings.scope, 3);
});

// [utest->req~workspace-operations~1]
test("superseded, cross-run and out-of-order responses cannot contaminate active results", () => {
  const w = new Workspace(source("A\n")), first = w.begin("solve"), second = w.begin("solve");
  assert.equal(first.signal.aborted, true);
  assert.equal(w.complete(first.ticket, result(first)), false);
  assert.equal(w.appendOutput(first.ticket, { identity: identity(first), sequence: 1, stream: "stdout", text: "late" }), false);
  assert.equal(w.appendOutput(second.ticket, { identity: { ...identity(second), revision: 99 }, sequence: 1, stream: "stdout", text: "wrong source" }), false);
  assert.equal(w.appendOutput(second.ticket, { identity: identity(second), sequence: 1, stream: "stdout", text: "good" }), true);
  assert.equal(w.appendOutput(second.ticket, { identity: identity(second), sequence: 1, stream: "stdout", text: "duplicate" }), false);
  assert.equal(w.appendOutput(second.ticket, { identity: identity(second, "other-native-run"), sequence: 2, stream: "stdout", text: "foreign" }), false);
  assert.equal(w.complete(second.ticket, result(second, "other-native-run")), false);
  assert.equal(w.complete(second.ticket, result(second)), true);
  assert.equal(w.complete(second.ticket, result(second)), false);
  const runs = w.document()!.runs;
  assert.equal(runs[0]!.status, "superseded");
  assert.equal(runs[1]!.output.map(e => e.text).join(""), "good");
});

// [utest->req~workspace-operations~1]
test("compilation has a separate lane and failures/cancellation retain older results", () => {
  const w = new Workspace(source("A\n")), solve = w.begin("solve");
  assert.equal(w.complete(solve.ticket, result(solve)), true);
  const next = w.begin("solve"), compile = w.begin("compile");
  assert.equal(next.signal.aborted, false);
  assert.equal(w.fail(compile.ticket, "compile rejected"), true);
  w.selectTool("configure");
  assert.equal(w.cancel(next.ticket), true);
  assert.equal(next.signal.aborted, true);
  assert.equal(w.cancel(next.ticket), false);
  const cancelled = result(next);
  assert.equal(cancelled.kind, "solve");
  if (cancelled.kind === "solve") assert.equal(w.complete(next.ticket, { kind: "solve", value: { ...cancelled.value, outcome: { kind: "cancelled" } } }), true);
  const runs = w.document({ tool: "ide", slot: "draft" })!.runs;
  assert.equal(runs[0]!.result!.kind, "solve");
  assert.equal(runs[2]!.error, "compile rejected");
  assert.equal(w.document()!.runs.length, 0);
});

// [utest->req~workspace-handoff~1]
test("explicit handoff copies only source/provenance and preserves destination settings", () => {
  const content = { ...source("Draft\n"), importBase: "https://example.org/models/root.cfr" };
  const w = new Workspace(content), op = w.begin("solve");
  w.complete(op.ticket, result(op));
  w.selectTool("configure");
  w.setSettings({ ...w.document()!.settings, scope: 7 });
  w.editFile("model.cfr", "Existing configuration\n");
  w.selectTool("ide");
  const proposal = w.proposeCopy({ tool: "configure", slot: "draft" });
  assert.ok(proposal.requiresConfirmation);
  assert.equal(w.open(proposal.id), "confirmation-required");
  assert.equal(text(w, { tool: "configure", slot: "draft" }), "Existing configuration\n");
  assert.equal(w.open(proposal.id, true), "opened");
  assert.equal(text(w), "Draft\n");
  assert.equal(w.document()!.source.importBase, content.importBase);
  assert.equal(w.document()!.settings.scope, 7);
  assert.equal(w.document()!.settings.limit, 10);
  assert.equal(w.document()!.runs.length, 0);
  assert.equal(w.document()!.canUndo, false);
  assert.equal(w.document()!.dirty, true);
  assert.notEqual(w.document()!.source.documentId, op.source.documentId);
  assert.equal(w.document({ tool: "ide", slot: "draft" })!.runs.length, 1);
});

// [utest->req~workspace-handoff~1]
test("stale confirmations and cancelled proposals cannot overwrite intervening work", () => {
  const w = new Workspace(source("Draft\n"));
  for (const change of [() => w.editFile("model.cfr", "Edited\n"),
    () => w.setSettings({ ...w.document()!.settings, scope: 4 }), () => { w.begin("compile"); }]) {
    const proposal = w.proposeOpen(source("Replacement\n"));
    change();
    assert.equal(w.open(proposal.id, true), "stale");
    assert.notEqual(text(w), "Replacement\n");
  }
  const cancelled = w.proposeOpen(source("Cancelled\n"));
  w.cancelOpen(cancelled.id);
  assert.equal(w.open(cancelled.id, true), "stale");
  assert.notEqual(text(w), "Cancelled\n");
});

// [utest->req~workspace-handoff~1]
// [utest->req~workspace-operations~1]
test("confirmed replacement cancels only that document and rejects its late output and saves", () => {
  const w = new Workspace(source("Draft\n")), draft = w.begin("solve");
  loadReference(w);
  const reference = w.begin("solve"), save = w.prepareSave();
  const proposal = w.proposeOpen(source("New reference\n"));
  assert.ok(proposal.reasons.includes("active-work"));
  assert.equal(w.open(proposal.id, true), "opened");
  assert.equal(reference.signal.aborted, true);
  assert.equal(draft.signal.aborted, false);
  assert.equal(w.complete(reference.ticket, result(reference)), false);
  assert.equal(w.finishSave(save.id, true), false);
  assert.equal(w.document()!.runs.length, 0);
  assert.equal(w.complete(draft.ticket, result(draft)), true);
});

// [utest->req~workspace-handoff~1]
test("routes restore local tool/source state without copying or starting work", () => {
  const w = new Workspace(source("Draft\n"));
  loadReference(w);
  const referenceRoute = w.route();
  w.selectTool("configure");
  w.editFile("model.cfr", "Configuration\n");
  assert.equal(w.restoreRoute(referenceRoute), "restored");
  assert.equal(text(w), "Reference\n");
  assert.equal(w.restoreRoute("#/optimize/reference"), "missing-reference");
  assert.equal(w.route(), referenceRoute);
  assert.equal(w.restoreRoute("#/unknown/draft"), "invalid");
  assert.equal(w.route(), referenceRoute);
  assert.equal(w.restoreRoute("#/configure/draft"), "restored");
  assert.equal(text(w), "Configuration\n");
  assert.equal(w.document()!.runs.length, 0);
});

// [utest->req~workspace-state~1]
// [utest->req~workspace-operations~1]
test("external mutation cannot alter a captured source, settings, output or accepted results", () => {
  const initial = { title: "Test", entry: "model.cfr", files: { "model.cfr": "A\n" } };
  const w = new Workspace(initial);
  initial.files["model.cfr"] = "Changed externally\n";
  assert.equal(text(w), "A\n");
  const op = w.begin("solve"), mutable = result(op);
  assert.equal(w.complete(op.ticket, mutable), true);
  if (mutable.kind === "solve") (mutable.value.records as { kind: "instance"; json: string }[]).push({ kind: "instance", json: "{}" });
  const stored = w.document()!.runs[0]!.result;
  assert.equal(stored?.kind, "solve");
  if (stored?.kind === "solve") assert.equal(stored.value.records.length, 1);
  assert.throws(() => { (w.document()!.source.files as Record<string, string>)["model.cfr"] = "Tampered"; });
  assert.throws(() => w.setSettings({ ...w.document()!.settings, tool: "configure" }));
  assert.throws(() => w.proposeOpen({ ...source("A"), files: { "../model.cfr": "A" }, entry: "../model.cfr" }));
});

// [utest->req~workspace-operations~1]
test("client startup failures stay on the captured operation after switching tools", async () => {
  const w = new Workspace(source("A\n")), op = w.begin("compile");
  const client: AnalysisClient = {
    compile: async () => { throw new Error("Compiler unavailable"); },
    solve: async () => { throw new Error("Unexpected solve"); },
  };
  const pending = executeOperation(w, client, op);
  w.selectTool("configure");
  assert.equal(await pending, true);
  assert.equal(w.document()!.runs.length, 0);
  const run = w.document({ tool: "ide", slot: "draft" })!.runs[0]!;
  assert.equal(run.status, "failed");
  assert.equal(run.error, "Compiler unavailable");
});

// [utest->req~workspace-handoff~1]
test("streaming output does not prevent a user from confirming replacement of active work", () => {
  const w = new Workspace(source("A\n")), op = w.begin("solve");
  const proposal = w.proposeOpen(source("Replacement\n"));
  w.appendOutput(op.ticket, { identity: identity(op), sequence: 1, stream: "stdout", text: "progress" });
  assert.equal(w.open(proposal.id, true), "opened");
  assert.equal(op.signal.aborted, true);
  assert.equal(text(w), "Replacement\n");
});

// [utest->req~workspace-operations~1]
test("dispatch is single-use, session-bound and reports a mismatched response as an error", async () => {
  const w = new Workspace(source("A\n")), foreign = new Workspace(), op = w.begin("compile");
  let calls = 0;
  const client: AnalysisClient = {
    compile: async () => {
      calls++;
      return { identity: { ...identity(op), revision: 100 }, format: "json", artifact: "wrong model", requested: {}, artifacts: [], diagnostics: [],
        process: { end: "exited", code: 0, signal: null, stdout: "wrong model", stderr: "" } };
    },
    solve: async () => { throw new Error("Unexpected solve"); },
  };
  assert.equal(await executeOperation(foreign, client, op), false);
  assert.equal(calls, 0);
  const first = executeOperation(w, client, op);
  assert.equal(await executeOperation(w, client, op), false);
  assert.equal(await first, false);
  assert.equal(calls, 1);
  assert.equal(w.document()!.runs[0]!.status, "failed");
  assert.match(w.document()!.runs[0]!.error!, /does not match/);
  assert.equal(w.document()!.runs[0]!.result, null);
  assert.equal(w.shouldWarnBeforeLeaving, false);
});

// [utest->req~workspace-operations~1]
test("retain the first native chunk numbered zero, including a whole compiler error in one chunk", () => {
  const w = new Workspace(source("A\n [ missing ]\n")), op = w.begin("compile");
  const event = { identity: identity(op), stream: "stderr" as const, text: "Unknown name: missing\n" };
  assert.equal(w.appendOutput(op.ticket, { ...event, sequence: -1 }), false);
  assert.equal(w.appendOutput(op.ticket, { ...event, sequence: 0 }), true);
  assert.equal(w.appendOutput(op.ticket, { ...event, sequence: 0 }), false);
  assert.deepEqual(w.document()!.runs[0]!.output, [{ sequence: 0, stream: "stderr", text: event.text }]);
});

// [utest->req~shell-editor~1]
test("asynchronous file loading keeps its original destination and rejects intervening edits", () => {
  const w = new Workspace(source("Original\n"));
  const destination = { tool: "ide", slot: "reference" } as const;
  const load = w.prepareOpen(destination);
  w.selectTool("configure");
  const proposal = w.proposeLoaded(load, source("Reference\n"));
  assert.ok(proposal);
  assert.deepEqual(proposal.destination, destination);
  assert.equal(w.open(proposal.id), "opened");
  assert.equal(text(w), "Reference\n");
  assert.equal(text(w, { tool: "ide", slot: "draft" }), "Original\n");
  const late = w.prepareOpen(destination);
  w.editFile("model.cfr", "User edit\n");
  assert.equal(w.proposeLoaded(late, source("Too late\n")), null);
  assert.equal(text(w), "User edit\n");
  const superseded = w.prepareOpen(destination), latest = w.prepareOpen(destination);
  assert.equal(w.proposeLoaded(superseded, source("Older request\n")), null);
  assert.ok(w.proposeLoaded(latest, source("Latest request\n")));
  const cancelled = w.prepareOpen(destination);
  w.cancelLoad(cancelled);
  assert.equal(w.proposeLoaded(cancelled, source("Cancelled\n")), null);
});

// [utest->req~compiler-artifacts~1]
test("a compilation cannot accept a response with a different requested inference strategy", () => {
  const w = new Workspace();
  w.setSettings({ ...w.document()!.settings, scopeStrategy: "none" });
  const op = w.begin("compile", "core");
  const result = { kind: "compile" as const, value: { identity: identity(op), format: op.format,
    requested: { scopeStrategy: "simple" as const }, artifacts: [], diagnostics: [], artifact: "wrong inference",
    process: { end: "exited" as const, code: 0, signal: null, stdout: "", stderr: "" } } };
  assert.equal(w.complete(op.ticket, result), false);
  assert.equal(w.document()!.runs[0]!.result, null);
});

// [utest->req~source-imports~1]
test("companion-file saves do not clear other unsaved files or entry/base changes", () => {
  const w = new Workspace(source("Main\n"));
  w.addFile("parts/base.cfr", "abstract Base\n");
  w.editFile("model.cfr", "Changed\n");
  const companion = w.prepareSave("parts/base.cfr");
  assert.equal(w.finishSave(companion.id, true), true); assert.equal(w.document()!.dirty, true);
  const main = w.prepareSave("model.cfr"); w.finishSave(main.id, true); assert.equal(w.document()!.dirty, false);
  w.setSourceOptions("parts/base.cfr", "https://example.org/base.cfr");
  const onlyFile = w.prepareSave("parts/base.cfr"); w.finishSave(onlyFile.id, true); assert.equal(w.document()!.dirty, true);
  w.finishSave(w.prepareSave().id, true); assert.equal(w.document()!.dirty, false);
  assert.throws(() => w.removeFile("parts/base.cfr"), /entry/);
  assert.throws(() => w.addFile("../escape.cfr"), /relative/);
  assert.throws(() => w.setSourceOptions("absent.cfr", ""), /entry/i);
  assert.throws(() => w.setSourceOptions("parts/base.cfr", "https://example.org/base.cfr#fragment"), /HTTP/);
});

// [utest->req~compiler-workflow~1]
test("batch compilation supersedes only the compile lane and rejects mixed native identities or settings", () => {
  const w = new Workspace(source("A\n"));
  const old = w.begin("compile"), solve = w.begin("solve"), batch = w.begin("compile-all");
  assert.equal(old.signal.aborted, true); assert.equal(solve.signal.aborted, false);
  const one = result({ ...batch, kind: "compile" }); assert.equal(one.kind, "compile"); if (one.kind !== "compile") return;
  const complete = { kind: "compile-all" as const, value: { identity: identity(batch), requested: batch.compiler,
    closure: null, imports: one.value.process, outputs: [one.value], status: "partial" as const } };
  assert.equal(w.complete(batch.ticket, { ...complete, value: { ...complete.value, outputs: [{ ...one.value, identity: { ...one.value.identity, runId: "foreign" } }] } }), false);
  assert.equal(w.complete(batch.ticket, { ...complete, value: { ...complete.value, outputs: [{ ...one.value, requested: { scopeStrategy: "none" } }] } }), false);
  assert.equal(w.complete(batch.ticket, complete), true);
  assert.equal(w.complete(solve.ticket, result(solve)), true);
});

// [utest->req~source-imports~1]
test("saved source bundles round-trip Unicode paths, companion contents, entry and URL base", async () => {
  const original = { title: "Bundle", entry: "nested/root.cfr", importBase: "https://example.org/remote/root.cfr", files: {
    "nested/root.cfr": '//# OPTIONS --import="../parts/café.cfr"\nA : Base\n', "parts/café.cfr": "abstract Base\n",
  } };
  const zip = unzipSync(encodeBundle(original));
  const folder = Object.entries(zip).map(([name, contents]) => {
    const file = new File([strFromU8(contents)], name);
    Object.defineProperty(file, "webkitRelativePath", { value: "Bundle/" + name }); return file;
  });
  assert.deepEqual(await readFolder(folder), original);
  const invalid = new File(["null"], MANIFEST); Object.defineProperty(invalid, "webkitRelativePath", { value: "Bundle/" + MANIFEST });
  await assert.rejects(readFolder([invalid]), /Invalid source bundle settings/);
});

// [utest->req~session-dock~1]
// [utest->req~session-recovery~1]
test("session replay is atomic, source-bound, ordered and independent of edited or selected documents", () => {
  const w = new Workspace(source("A ?\n")), operation = w.begin("session");
  const bounds = { defaultScope: 1, named: { A: 1 }, integers: null };
  const generation = { id: "generation", documentId: operation.source.documentId, revision: 0, entry: "model.cfr", requested: operation.settings,
    identity: identity(operation), backend: "choco" as const, declarations: null, bounds, boundsRevision: 0, records: 1, epochRecords: 1, outcome: "instances" as const };
  const snapshot = { sessionId: operation.ticket.operationId, state: "ready" as const, generation, exit: null, message: null, cursor: 3,
    request: { requestId: "start", action: { kind: "start" as const }, status: "finished" as const, message: null } };
  const poll = { snapshot, cursor: 3, more: false, events: [
    { cursor: 1, kind: "generation" as const, generation, source: operation.source },
    { cursor: 2, kind: "output" as const, generationId: generation.id, identity: generation.identity, output: { sequence: 0, stream: "stdout" as const, text: "raw native output" } },
    { cursor: 3, kind: "solutions" as const, generationId: generation.id, identity: generation.identity, boundsRevision: 0, bounds,
      records: [{ kind: "instance" as const, json: '{"elements":[],"exact":9007199254740993}' }], outcome: "instances" as const },
  ] };
  w.editFile("model.cfr", "B ?\n"); w.selectTool("configure");
  for (const damaged of [
    { ...poll, cursor: 2 },
    { ...poll, snapshot: { ...snapshot, generation: { ...generation, revision: 1 } } },
    { ...poll, events: poll.events.map((e, i) => i === 2 ? { ...e, identity: { ...generation.identity, runId: "foreign" } } : e) },
  ]) assert.equal(w.sessionEvents(operation.ticket, damaged), false);
  assert.equal(w.document(operation.ticket)!.runs[0]!.output.length, 0, "invalid pages cannot partially append");
  assert.equal(w.sessionEvents(operation.ticket, poll), true);
  assert.equal(w.sessionEvents(operation.ticket, poll), false, "replayed pages cannot duplicate records");
  assert.equal(w.document()!.runs.length, 0);
  const run = w.document(operation.ticket)!.runs[0]!;
  assert.equal(run.matchesCurrentSource, false); assert.equal(run.source.files["model.cfr"], "A ?\n");
  assert.equal(run.session!.records[0]!.record.json, '{"elements":[],"exact":9007199254740993}');
  assert.equal(run.session!.records[0]!.bounds!.named.A, 1);
  const replacement = w.proposeOpen(source("Replacement\n"), operation.ticket);
  assert.ok(replacement.reasons.includes("active-work")); w.open(replacement.id, true);
  assert.equal(operation.signal.aborted, true); assert.equal(w.sessionEvents(operation.ticket, poll), false);
});

function reloadCompilation(operation: Operation, options: { primary?: boolean; cancelled?: boolean } = {}): OperationResult {
  const compiled = result({ ...operation, kind: "compile" }); if (compiled.kind !== "compile") throw new Error("Fixture");
  const closure = { entry: "model.cfr", inputDigest: "captured-bundle", digest: "captured-imports", files: [{ id: "model.cfr", path: "model.cfr", text: operation.source.files["model.cfr"]! }] };
  return { kind: "compile-all", value: { identity: identity(operation), requested: operation.compiler, closure,
    imports: compiled.value.process, outputs: [{ ...compiled.value, artifact: options.primary === false ? null : "JSON", format: "json" }],
    status: options.cancelled ? "cancelled" : "partial" } };
}
function sessionPage(operation: Operation, reload?: import("../src/sessions/contract.ts").SessionReload): import("../src/sessions/contract.ts").SessionPoll {
  const generation = { id: operation.ticket.operationId, documentId: operation.source.documentId, revision: operation.source.revision,
    entry: operation.source.entry, requested: operation.settings, identity: identity(operation, operation.ticket.operationId),
    backend: "choco" as const, declarations: null, bounds: null, boundsRevision: 0, records: 0, epochRecords: 0, outcome: null };
  return { snapshot: { sessionId: operation.ticket.operationId, state: "ready", generation, exit: null, message: null,
    request: { requestId: "start", action: { kind: "start" }, status: "finished", message: null }, cursor: 1, ...(reload ? { reload } : {}) },
    events: [{ cursor: 1, kind: "generation", generation, source: operation.source }], cursor: 1, more: false };
}

// [utest->req~session-reload~1]
test("Compile captures its exact session, source, imports and settings across edits and tool/Reference selection", () => {
  const w = new Workspace(source("A ?\n")), original = w.begin("session");
  assert.equal(w.sessionEvents(original.ticket, sessionPage(original)), true);
  w.editFile("model.cfr", "A ?\nB ?\n"); w.setSettings({ ...w.document()!.settings, scopeStrategy: "none", limit: 3 });
  const compile = w.begin("compile-all");
  w.editFile("model.cfr", "C ?\n"); w.setSettings({ ...w.document()!.settings, scopeStrategy: "simple", limit: 9 });
  loadReference(w); w.begin("session"); w.selectTool("configure"); w.begin("session");
  assert.equal(w.complete(compile.ticket, reloadCompilation(compile)), true);
  const reload = w.beginReload(compile.ticket)!;
  assert.ok(reload); assert.equal(reload.reloadFrom, original.ticket.operationId);
  assert.equal(reload.source.files["model.cfr"], "A ?\nB ?\n"); assert.equal(reload.source.revision, compile.source.revision);
  assert.equal(reload.settings.scopeStrategy, "none"); assert.equal(reload.settings.limit, 3);
  assert.equal(reload.imports!.digest, "captured-imports"); assert.equal(w.beginReload(compile.ticket), null);
  assert.equal(w.document(original.ticket)!.activeSessionId, original.ticket.operationId, "preparation leaves the original active");
  assert.equal(w.document(original.ticket)!.pendingReloadId, reload.ticket.operationId);
  assert.notEqual(w.document()!.activeSessionId, reload.ticket.operationId);
  w.selectTool("ide"); w.selectSource("draft");
  assert.throws(() => w.begin("compile-all"), /pending reload/); assert.throws(() => w.begin("session"), /pending reload/);
  w.editFile("model.cfr", "Still editable\n");
  const page = sessionPage(reload, { fromSessionId: original.ticket.operationId, status: "committed", message: null });
  const committed = { ...page, snapshot: { ...page.snapshot, cursor: 2 } };
  assert.equal(w.sessionEvents(reload.ticket, { ...committed, more: true }), true);
  assert.equal(w.document()!.activeSessionId, original.ticket.operationId, "paged replay cannot promote before all events arrive");
  assert.equal(w.sessionEvents(reload.ticket, { ...committed, events: [{ cursor: 2, kind: "reload", generationId: reload.ticket.operationId,
    reload: committed.snapshot.reload! }], cursor: 2 }), true);
  assert.equal(w.document()!.activeSessionId, reload.ticket.operationId); assert.equal(w.document()!.pendingReloadId, null);
  const oldPage = sessionPage(original), closed = { ...oldPage, snapshot: { ...oldPage.snapshot, state: "closed" as const, cursor: 2 } };
  assert.equal(w.sessionEvents(original.ticket, { ...closed, cursor: 2, events: [{ cursor: 2, kind: "closed", reason: "quit", message: null, exit: null }] }), true);
  assert.equal(w.document()!.runs[0]!.status, "finished", "retired session still receives its actual close acknowledgement");
  assert.equal(w.document()!.source.files["model.cfr"], "Still editable\n");
});

// [utest->req~session-reload~1]
test("failed, cancelled, superseded or retargeted compilations cannot replace the loaded session", () => {
  for (const reason of ["failed", "cancelled", "cancel-race", "superseded", "replaced-session", "no-session", "wrong-relation"] as const) {
    const w = new Workspace(source("A ?\n")), original = reason === "no-session" ? null : w.begin("session");
    const compile = w.begin("compile-all");
    if (reason === "superseded") w.begin("compile-all");
    if (reason === "cancel-race") w.cancel(compile.ticket);
    if (reason === "replaced-session") { w.sessionConnection(original!.ticket, "lost", "Disconnected"); w.begin("session"); }
    w.complete(compile.ticket, reloadCompilation(compile, { primary: reason !== "failed", cancelled: reason === "cancelled" }));
    const candidate = w.beginReload(compile.ticket);
    if (reason !== "wrong-relation") { assert.equal(candidate, null, reason); continue; }
    assert.ok(candidate);
    assert.equal(w.sessionEvents(candidate.ticket, sessionPage(candidate, { fromSessionId: "another-session", status: "committed", message: null })), false);
    assert.equal(w.document()!.activeSessionId, original!.ticket.operationId);
    const opened = w.proposeOpen(source("Replacement\n")); w.open(opened.id, true);
    assert.equal(original!.signal.aborted, true); assert.equal(candidate.signal.aborted, true);
    assert.equal(w.sessionEvents(candidate.ticket, sessionPage(candidate, { fromSessionId: original!.ticket.operationId, status: "committed", message: null })), false);
  }
});


// [utest->req~configuration-reset~1]
test("explicit Configure Reload captures loaded source/imports across editor changes and refuses stale or overlapping targets", () => {
  const w = new Workspace(); w.selectTool("configure"); w.editFile("model.cfr", "Loaded ?\n");
  const original = w.begin("session"), page = sessionPage(original);
  const closure = { entry: "model.cfr", inputDigest: identity(original).sourceDigest, digest: "loaded-imports", files: [{ id: "model.cfr", path: "model.cfr", text: "Loaded ?\n" }] };
  const loaded = { ...page, snapshot: { ...page.snapshot, cursor: 2 }, cursor: 2,
    events: [...page.events, { cursor: 2, kind: "imports" as const, generationId: page.snapshot.generation.id, closure }] };
  assert.equal(w.sessionEvents(original.ticket, loaded), true); w.sessionConnection(original.ticket, "connected", null);
  w.editFile("model.cfr", "UnsavedNewer ?\n"); w.setSettings({ ...w.document()!.settings, scopeStrategy: "none" });
  w.selectTool("ide");
  const reset = w.beginLoadedReload(original.ticket);
  assert.equal(reset.source.files["model.cfr"], "Loaded ?\n"); assert.equal(reset.source.revision, original.source.revision);
  assert.deepEqual(reset.settings, original.settings); assert.equal(reset.imports!.digest, "loaded-imports");
  assert.equal(w.document(original.ticket)!.activeSessionId, original.ticket.operationId);
  assert.equal(w.document(original.ticket)!.source.files["model.cfr"], "UnsavedNewer ?\n");
  assert.equal(reset.ticket.tool, "configure"); assert.equal(w.active.tool, "ide");
  assert.throws(() => w.beginLoadedReload(original.ticket), /captured, ready/);
  assert.throws(() => w.beginLoadedReload({ ...original.ticket, documentId: "wrong" }), /captured, ready/);
  const committed = sessionPage(reset, { fromSessionId: original.ticket.operationId, status: "committed", message: null });
  assert.equal(w.sessionEvents(reset.ticket, committed), true);
  assert.throws(() => w.beginLoadedReload(original.ticket), /captured, ready/);
});

// [utest->req~workspace-handoff~1]
test("proposeAlternate opens into Reference without replacing Draft and checks destination staleness", () => {
  const w = new Workspace(source("InitialDraft\n"));
  const primary = w.proposeOpen(source("Incoming\n"));
  assert.equal(primary.destination.slot, "draft");
  assert.equal(primary.requiresConfirmation, true);
  const alt = w.proposeAlternate(primary.id);
  assert.ok(alt);
  assert.equal(alt.destination.slot, "reference");
  assert.equal(alt.requiresConfirmation, false);
  w.cancelOpen(primary.id);
  assert.equal(w.open(alt.id, false), "opened");
  assert.equal(w.active.slot, "reference");
  assert.equal(text(w, { tool: "ide", slot: "draft" }), "InitialDraft\n");
  assert.equal(text(w, { tool: "ide", slot: "reference" }), "Incoming\n");

  const refPrimary = w.proposeOpen(source("Second\n"));
  assert.equal(refPrimary.destination.slot, "reference");
  const draftAlt = w.proposeAlternate(refPrimary.id);
  assert.ok(draftAlt);
  assert.equal(draftAlt.destination.slot, "draft");
  assert.equal(draftAlt.requiresConfirmation, true);
  w.editFile("model.cfr", "ChangedDraft\n", { tool: "ide", slot: "draft" });
  assert.equal(w.open(draftAlt.id, true), "stale");
  w.cancelOpen(refPrimary.id);
  assert.equal(text(w, { tool: "ide", slot: "draft" }), "ChangedDraft\n");
});
