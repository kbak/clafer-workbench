import { test } from "node:test";
import assert from "node:assert/strict";
import { ClaferToolchain, installationFromRoot } from "../server/toolchain.ts";
import { Workspace } from "../src/workspace/workspace.ts";
import { executeOperation } from "../src/workspace/operations.ts";

const root = process.env.CLAFER_TOOLCHAIN_ROOT;
if (!root) throw new Error("Set CLAFER_TOOLCHAIN_ROOT and prepare the pinned toolchain before integration tests");
const client = new ClaferToolchain(installationFromRoot(root));

// [utest->req~workspace-operations~1]
// [utest->req~workspace-state~1]
test("native compile/solve keep Draft and Reference results distinct through background edits", async () => {
  const w = new Workspace({ title: "Draft", entry: "model.cfr", files: { "model.cfr": "DraftNode\n" } });
  const draft = w.begin("compile");
  const compilation = executeOperation(w, client, draft);
  const ref = w.proposeOpen({ title: "Reference", entry: "model.cfr", files: { "model.cfr": "ReferenceNode\n" } }, { tool: "ide", slot: "reference" });
  assert.equal(w.open(ref.id), "opened");
  const reference = w.begin("solve"), solving = executeOperation(w, client, reference);
  w.editFile("model.cfr", "EditedReference\n");
  w.selectTool("configure");
  assert.deepEqual(await Promise.all([compilation, solving]), [true, true]);
  assert.equal(w.document()!.runs.length, 0);
  const draftRun = w.document({ tool: "ide", slot: "draft" })!.runs[0]!;
  const referenceRun = w.document({ tool: "ide", slot: "reference" })!.runs[0]!;
  assert.equal(draftRun.result?.kind, "compile");
  if (draftRun.result?.kind === "compile") assert.match(draftRun.result.value.artifact!, /DraftNode/);
  assert.equal(referenceRun.result?.kind, "solve");
  if (referenceRun.result?.kind === "solve") {
    assert.equal(referenceRun.result.value.outcome.kind, "limited");
    assert.match(referenceRun.result.value.records[0]!.json, /ReferenceNode/);
    assert.doesNotMatch(referenceRun.result.value.records[0]!.json, /EditedReference/);
  }
  assert.equal(draftRun.matchesCurrentSource, true);
  assert.equal(referenceRun.matchesCurrentSource, false);
  assert.notEqual(draftRun.identity!.runId, referenceRun.identity!.runId);
  assert.ok(referenceRun.output.some(event => event.text.includes("ReferenceNode")));
});

// [utest->req~workspace-operations~1]
test("failed native recompilation preserves previously generated results and both raw outputs", async () => {
  const w = new Workspace({ title: "Model", entry: "model.cfr", files: { "model.cfr": "A\n" } });
  assert.equal(await executeOperation(w, client, w.begin("solve")), true);
  w.editFile("model.cfr", "A\n  [ missing ]\n");
  assert.equal(await executeOperation(w, client, w.begin("compile")), true);
  const [solve, compile] = w.document()!.runs;
  assert.equal(solve!.result?.kind, "solve");
  assert.equal(solve!.matchesCurrentSource, false);
  if (solve!.result?.kind === "solve") assert.equal(solve!.result.value.records.length, 1);
  assert.equal(compile!.result?.kind, "compile");
  if (compile!.result?.kind === "compile") {
    assert.equal(compile!.result.value.artifact, null);
    assert.notEqual(compile!.result.value.process.code, 0);
    for (const stream of ["stdout", "stderr"] as const) {
      assert.equal(compile!.output.filter(event => event.stream === stream).map(event => event.text).join(""),
        compile!.result.value.process[stream]);
    }
  }
  assert.ok(solve!.output.length > 0);
  assert.match(compile!.output.map(event => event.text).join(""), /missing/);
});

// [utest->req~workspace-operations~1]
test("cancelling from another tool stops the captured native run and retains completed records", async () => {
  const w = new Workspace({ title: "Choices", entry: "model.cfr", files: {
    "model.cfr": Array.from({ length: 18 }, (_, i) => `Choice${i} ?`).join("\n") + "\n",
  } });
  w.setSettings({ ...w.document()!.settings, limit: 100000 });
  const operation = w.begin("solve");
  let cancelled = false;
  const observedClient = {
    compile: client.compile.bind(client),
    solve: (source: Parameters<typeof client.solve>[0], settings: Parameters<typeof client.solve>[1], options: Parameters<typeof client.solve>[2]) =>
      client.solve(source, settings, { ...options, onOutput: event => {
        options?.onOutput?.(event);
        if (!cancelled && event.text.includes('"elements"')) {
          w.selectTool("optimize");
          cancelled = w.cancel(operation.ticket);
        }
      } }),
  };
  assert.equal(await executeOperation(w, observedClient, operation), true);
  assert.equal(cancelled, true);
  assert.equal(w.active.tool, "optimize");
  assert.equal(w.document()!.runs.length, 0);
  const run = w.document({ tool: "ide", slot: "draft" })!.runs[0]!;
  assert.equal(run.result?.kind, "solve");
  if (run.result?.kind === "solve") {
    assert.equal(run.result.value.outcome.kind, "cancelled");
    assert.ok(run.result.value.records.length > 0);
    assert.ok(run.result.value.process.stdout.includes('"elements"'));
  }
});
