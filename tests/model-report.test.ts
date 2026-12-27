import { test } from "node:test";
import assert from "node:assert/strict";
import { runtimeModelReport } from "../server/model-report.ts";
import { sessionAction } from "../src/sessions/protocol.ts";
import type { NativeSessionReply } from "../server/native-session.ts";
const stdout = "Integer range = -8..7 (bitwidth = 4)\nGlobal scope  = 1\n\n--- model.cfr\n1. | A ?   |      scope = 1\n\nAlloy> ";
const bounds = { defaultScope: 1, named: { A: 1 }, integers: { min: -8, max: 7, bitwidth: 4 } };
const reply = (data = {}) => ({ end: "ready", stdout, stderr: "", ...data }) as NativeSessionReply;

// [utest->req~runtime-model~1]
test("runtime report completion requires native framing and consistent bounds while retaining exact streams", () => {
  assert.deepEqual(sessionAction({ kind: "clafer-model" }), { kind: "clafer-model" });
  assert.throws(() => sessionAction({ kind: "clafer-model", source: "new" }));
  const report = runtimeModelReport(reply(), "request", bounds, 3);
  assert.equal(report.outcome, "complete"); assert.equal(report.stdout, stdout);
  assert.deepEqual(report.bounds, bounds); assert.equal(report.boundsRevision, 3);
  assert.equal(runtimeModelReport(reply(), "request", null, 3).bounds, null);
  for (const data of [{ stdout: "Alloy> " }, { stdout: stdout.replace(/Alloy> $/, "") }, { stdout: stdout.replace("scope  = 1", "scope  = 2") }, { stdout: stdout.replace("bitwidth = 4", "bitwidth = 5") }]) {
    const invalid = runtimeModelReport(reply(data), "request", bounds, 3); assert.equal(invalid.outcome, "protocol-error"); assert.equal(invalid.stdout, data.stdout);
  }
  const sourceLiteral = stdout.replace("A ?", 's -> string [ s = "<script>broken</script>" ]');
  assert.equal(runtimeModelReport(reply({ stdout: sourceLiteral }), "request", bounds, 0).stdout, sourceLiteral);
  for (const end of ["killed", "cancelled", "output-limit", "timed-out"]) {
    const partial = runtimeModelReport(reply({ end, stdout: stdout.slice(0, -8), stderr: "native interruption\n" }), "request", bounds, 3);
    assert.equal(partial.outcome, end); assert.equal(partial.stderr, "native interruption\n"); assert.notEqual(partial.message, null);
  }
  assert.equal(runtimeModelReport(reply({ stderr: "could not compute unsat core" }), "request", bounds, 3).outcome, "tool-error");
});
