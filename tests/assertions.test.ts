import { test } from "node:test";
import assert from "node:assert/strict";
import { assertionCheck, selectedAssertions } from "../server/assertions.ts";
import { sessionAction, sessionSolutions } from "../src/sessions/protocol.ts";
import type { AssertionDeclaration, ResolvedBackend } from "../src/sessions/contract.ts";
import type { NativeSessionReply } from "../server/native-session.ts";
const a: AssertionDeclaration = { index: 0, file: "lib.cfr", line: 3, endLine: 4, column: 9, modelLine: 8, expression: "some A ||\n no A\n", nativeLabel: "some A ||\n no A\n (lib.cfr:3:9)" };
const b = { ...a, index: 1, line: 6, endLine: 6, modelLine: 11, expression: "some B", nativeLabel: "some B (lib.cfr:6:9)" };
const reply = (stdout: string, extra = {}) => ({ stdout, stderr: "", end: "ready", ...extra }) as NativeSessionReply;
const context = (backend: ResolvedBackend = "choco") => ({ requestId: "check", backend, temporal: false, catalogue: [a, b], line: null,
  bounds: { defaultScope: 1, named: {}, integers: null }, boundsRevision: 2, priorRecords: 4, feasibility: "unknown" as const });

// [utest->req~assertion-checks~1]
test("native line selection retains backend differences and normalizes legacy all-assertion arguments", () => {
  for (const line of [null, 0, -4]) assert.deepEqual(sessionAction({ kind: "check", line }), { kind: "check", line: null });
  for (const line of [1.5, "3", NaN, 2147483648]) assert.throws(() => sessionAction({ kind: "check", line }));
  assert.throws(() => sessionAction({ kind: "check", line: 3, file: "lib.cfr" }));
  for (const backend of ["choco", "alloy"] as const) assert.deepEqual(selectedAssertions([a, b], backend, 4), [a]);
  assert.deepEqual(selectedAssertions([a, b], "z3", 4), []); assert.deepEqual(selectedAssertions([a, b], "z3", 8), [a]);
});

// [utest->req~assertion-checks~1]
test("multiline headers and exact witnesses correlate without interpreting JSON strings as diagnostics", () => {
  const json = '{"elements":[{"ident":"value","uid":"value$1","value":"Z3 search is inconclusive:\\nNo counterexample: injected","elements":[]}]}';
  for (const backend of ["choco", "alloy"] as const) {
    const result = assertionCheck(reply(`No counterexample: ${a.nativeLabel}\nCounterexample of: ${b.nativeLabel}\n${json}\n2 assertion(s) checked within the scopes: 1 with a counterexample.\n${backend === "choco" ? "Choco" : "Alloy"}> `), context(backend));
    assert.equal(result.check.outcome, "complete"); assert.equal(result.check.feasibility, "feasible");
    assert.deepEqual(result.check.results.map(r => [r.status, r.witnessOrdinal]), [["no-counterexample", null], ["counterexample", 5]]);
    assert.equal(result.records[0]!.json, json); assert.equal(result.check.boundsRevision, 2);
  }
});

// [utest->req~assertion-checks~1]
test("missing metadata, summary mismatches, absent witnesses and partial replies cannot claim success", () => {
  const first = `Counterexample of: ${a.nativeLabel}\n{"elements":[]}\n`;
  for (const ending of ["", `No counterexample: ${b.nativeLabel}\n1 assertion(s) checked within the scopes: 1 with a counterexample.\nChoco> `]) {
    const result = assertionCheck(reply(first + ending), context());
    assert.equal(result.check.outcome, "protocol-error"); assert.equal(result.records.length, 1);
  }
  const missing = assertionCheck(reply(`Counterexample of: ${a.nativeLabel}\nChoco> `), context());
  assert.equal(missing.check.outcome, "protocol-error"); assert.equal(missing.check.results[0]!.witnessOrdinal, null);
  assert.equal(missing.check.results[1]!.status, "unreported");
  assert.equal(assertionCheck(reply("Z3> "), { ...context("z3"), catalogue: undefined }).check.outcome, "protocol-error");
  assert.equal(assertionCheck(reply("Z3> "), { ...context("z3"), catalogue: [] }).check.outcome, "no-assertions");
  for (const end of ["cancelled", "timed-out", "output-limit", "killed"]) {
    const result = assertionCheck(reply(first, { end }), context());
    assert.equal(result.check.outcome, end); assert.equal(result.records.length, 1); assert.equal(result.check.results[1]!.status, "unreported");
  }
  assert.equal(assertionCheck(reply(first, { stderr: "Z3 search is inconclusive: timeout" }), context()).check.outcome, "inconclusive");
  assert.equal(assertionCheck(reply(first, { stderr: "native failure" }), context()).check.outcome, "tool-error");
});

// [utest->req~assertion-checks~1]
test("temporal headers do not depend on available bound values and vacuity is not a proof of feasibility", () => {
  const header = "lib.cfr:3:9: Assertion holds within the scopes and maximum trace length.\nZ3> ";
  const ctx = { ...context("z3"), temporal: true, bounds: null, catalogue: [a] };
  assert.equal(assertionCheck(reply(header), ctx).check.feasibility, "unknown");
  const warning = "Warning: Model has no trace within the scopes and maximum trace length (tl=1); assertions hold vacuously. Increase --tl or the scopes, or check the model for contradictions.\n";
  assert.equal(assertionCheck(reply(warning + header), ctx).check.feasibility, "infeasible");
  const conflict = assertionCheck(reply(warning + header), { ...ctx, feasibility: "feasible" });
  assert.equal(conflict.check.outcome, "protocol-error"); assert.equal(conflict.check.feasibility, "unknown");
  const invalidTrace = '{"states":[{"elements":[]}],"loop":1}';
  assert.equal(assertionCheck(reply(`lib.cfr:3:9: Assertion has a counterexample.\n${invalidTrace}\nZ3> `), ctx).check.outcome, "protocol-error");
});

// [utest->req~assertion-checks~1]
// [utest->req~session-controls~1]
test("native Alloy empty search without a near-miss stays distinct from successful assertion feasibility", () => {
  const empty = reply("Alloy> ", { stderr: "The model is unsatisfiable; no near-miss could be constructed from this core:\n  1) A 1\n" });
  assert.equal(sessionSolutions(empty, 0).outcome, "infeasible-within-bounds");
  assert.equal(sessionSolutions(empty, 1).outcome, "exhausted");
});
