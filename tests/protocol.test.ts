import { test } from "node:test";
import assert from "node:assert/strict";
import { observedBackend, readSolutions, solveOutcome } from "../src/toolchain/protocol.ts";
import type { ProcessResult } from "../src/toolchain/contract.ts";
const result = (stdout: string, rest: Partial<ProcessResult> = {}): ProcessResult =>
  ({ stdout, stderr: "", code: 0, signal: null, end: "exited", ...rest });

// [utest->req~native-results~1]
test("retain original numeric tokens, repeated instances and native trace envelopes", () => {
  const json = '{"elements":[{"uid":"x$0","value":9007199254740993},{"uid":"x$1","value":0.10000000000000000001}]}';
  const trace = '{"states":[{"elements":[]}],"loop":0}';
  const parsed = readSolutions(`Compiling...\n${json}\n${trace}\n`);
  assert.deepEqual(parsed, { malformed: false, records: [{ kind: "instance", json }, { kind: "trace", json: trace }] });
  assert.equal(readSolutions(json + '\n{"elements":').malformed, true);
  assert.equal(readSolutions('{"unrecognized":[]}').malformed, true);
  assert.equal(readSolutions('{"states":[7],"loop":0}').malformed, true);
  assert.equal(readSolutions('{"states":[],"loop":0}').malformed, true);
});

// [utest->req~native-outcomes~1]
test("limit, bounded infeasibility and exhaustion require native completion evidence", () => {
  assert.deepEqual(solveOutcome(result("Generated 1 instance(s) within the scope\n"), 1, 1, false), { kind: "limited", count: 1 });
  assert.deepEqual(solveOutcome(result("Generated 1 instance(s) within the scope\n"), 1, 2, false), { kind: "exhausted", count: 1 });
  assert.deepEqual(solveOutcome(result("Generated 0 trace(s) within the scopes and maximum trace length\n"), 0, 2, false), { kind: "infeasible-within-bounds" });
  assert.deepEqual(solveOutcome(result(""), 0, 2, false), { kind: "protocol-error" });
  assert.deepEqual(solveOutcome(result("Generated 2 instance(s) within the scope\n"), 1, 2, false), { kind: "protocol-error" });
  assert.deepEqual(solveOutcome(result("Generated 1 instance(s) within the scope\n"), 1, 2, true), { kind: "protocol-error" });
});

// [utest->req~native-outcomes~1]
test("partial data survives interruption, and diagnostic text is not a result", () => {
  const json = '{"elements":[{"value":"Z3 search is inconclusive: UNKNOWN"}]}';
  assert.deepEqual(solveOutcome(result(json + "\nGenerated 1 instance(s) within the scope\n"), 1, 2, false), { kind: "exhausted", count: 1 });
  assert.deepEqual(solveOutcome(result("", { code: 1, stderr: "clafersg: Z3 search is inconclusive: UNKNOWN: timeout" }), 1, 2, false), { kind: "inconclusive", phase: "solving" });
  for (const end of ["cancelled", "timed-out", "output-limit"] as const) {
    assert.deepEqual(solveOutcome(result(json, { end, code: null }), 1, 2, true), { kind: end });
  }
  assert.deepEqual(solveOutcome(result("", { code: 1, stderr: "Name resolver error" }), 0, 2, false), { kind: "tool-error" });
  assert.equal(observedBackend("auto", "Solving with Choco...", "clafersg: Falling back to Z3 for these integer bounds."), "z3");
  assert.equal(observedBackend("auto", "", ""), null);
  assert.equal(observedBackend("auto", 'Solving with Choco...\n{"elements":[{"value":"Falling back to Z3"}]}', ""), "choco");
});
