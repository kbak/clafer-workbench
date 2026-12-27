import { test } from "node:test";
import assert from "node:assert/strict";
import { sessionAction, scopeCommand, effectiveBounds, sessionSolutions, sessionBackend } from "../src/sessions/protocol.ts";
const bounds = { defaultScope: 1, named: { A: 0, B: 2147483647 }, integers: null };

// [utest->req~session-controls~1]
test("typed actions reject injected commands, invalid numbers and overflowing native increments", () => {
  for (const action of [null, { kind: "n" }, { kind: "next", count: 0 }, { kind: "next", count: 1.5 },
    { kind: "quit", command: "n" }, { kind: "named-scope", uid: "A\nq", value: 1 },
    { kind: "named-scope", uid: "A", value: -1 }, { kind: "increment-global", delta: 2147483648 }]) assert.throws(() => sessionAction(action));
  assert.throws(() => scopeCommand(sessionAction({ kind: "default-scope", value: 0 }), "choco", bounds));
  assert.equal(scopeCommand(sessionAction({ kind: "default-scope", value: 0 }), "alloy", bounds), "S 0");
  assert.throws(() => scopeCommand(sessionAction({ kind: "increment-global", delta: -1 }), "choco", bounds));
  assert.throws(() => scopeCommand(sessionAction({ kind: "increment-global", delta: 1 }), "alloy", bounds));
  assert.throws(() => scopeCommand(sessionAction({ kind: "increment-scope", uid: "B", delta: 1 }), "z3", bounds));
  assert.throws(() => scopeCommand(sessionAction({ kind: "named-scope", uid: "missing", value: 1 }), "choco", bounds));
  assert.throws(() => scopeCommand(sessionAction({ kind: "max-int", value: 31 }), "z3", bounds));
  assert.throws(() => scopeCommand(sessionAction({ kind: "max-int", value: 536870912 }), "alloy", bounds));
  assert.equal(scopeCommand(sessionAction({ kind: "increment-scope", uid: "A", delta: -1 }), "alloy", bounds), "i A -1");
});

// [utest->req~session-controls~1]
test("native readback retains zero scopes and rounded integers without inventing missing bounds", () => {
  const choco = effectiveBounds("choco", "Global scope = 2\n  A scope = 0\n\nChoco> ", " 'm'axInt   -1\n");
  assert.equal(choco.defaultScope, 2); assert.equal(choco.named.A, 0);
  assert.deepEqual(choco.integers, { max: -1, min: null, bitwidth: null });
  const alloy = effectiveBounds("alloy", "Global scope = 1\n  A scope = 1\nAlloy> ", "Integer range = -16..15 (bitwidth = 5)\nsource\n");
  assert.deepEqual(alloy.integers, { min: -16, max: 15, bitwidth: 5 });
  const z3 = effectiveBounds("z3", "A = 1\n\nZ3> ", "", '[{"lpqName":"","scope":0},{"lpqName":"A","scope":1}]');
  assert.equal(z3.defaultScope, 0); assert.equal(z3.named.A, 1); assert.equal(z3.integers, null);
  assert.throws(() => effectiveBounds("z3", "A = 1", "", "[]"));
  assert.throws(() => effectiveBounds("choco", "Global scope = 1\n  A scope = 0\n  A scope = 1", " 'm'axInt 127"));
  assert.throws(() => effectiveBounds("alloy", "Global scope = 1", "Integer range = -16..31 (bitwidth = 5)"));
});

// [utest->req~session-controls~1]
test("only native completion diagnostics classify search and only the final prompt resolves a ready backend", () => {
  const reply = (stdout: string, stderr = "", end = "ready") => ({ stdout, stderr, end });
  const json = '{"elements":[{"value":9007199254740993,"text":"No more instances found. Z3 search is inconclusive:"}]}';
  const solution = sessionSolutions(reply(json + "\nChoco> "), 0);
  assert.equal(solution.outcome, "instances"); assert.equal(solution.records[0]!.json, json);
  assert.equal(sessionSolutions(reply("No more instances found.\nChoco> "), 0).outcome, "infeasible-within-bounds");
  assert.equal(sessionSolutions(reply("", "No more instances found. Try increasing scopes."), 2).outcome, "exhausted");
  assert.equal(sessionSolutions(reply("", 'Exception in thread "main" org.clafer.z3.Z3Backend$Inconclusive: Z3 search is inconclusive: UNKNOWN', "exited"), 2).outcome, "inconclusive");
  assert.equal(sessionSolutions(reply("", "Invalid model text: Z3 search is inconclusive:", "exited"), 0).outcome, "tool-error");
  assert.equal(sessionSolutions(reply("{malformed\nNo more instances found."), 0).outcome, "protocol-error");
  assert.equal(sessionSolutions(reply(json + "\n", "", "killed"), 0).records[0]!.json, json);
  assert.equal(sessionSolutions(reply("No more instances found.", "", "timed-out"), 0).outcome, "timed-out");
  assert.equal(sessionSolutions(reply(json, "Z3 search is inconclusive: UNKNOWN", "killed"), 0).outcome, "killed");
  assert.equal(sessionBackend(reply('{"elements":[{"text":"Choco> "}]}\n\nZ3> ')), "z3");
  assert.equal(sessionBackend(reply('{"elements":[{"text":"Choco> "}]}')), null);
  assert.equal(sessionBackend(reply("Choco> ", "", "exited")), null);
});

// [utest->req~temporal-controls~1]
test("temporal actions require exact target fields and trace exhaustion is distinct from absent alternatives", () => {
  for (const action of [{ kind: "fork", state: -1, ordinal: 1, boundsRevision: 0 }, { kind: "fork", state: 0, ordinal: 0, boundsRevision: 0 },
    { kind: "next-configuration", ordinal: 1 }, { kind: "trace-length", value: 0 }, { kind: "trace-length", value: 1.1 },
    { kind: "fork", state: "0\nn", ordinal: 1, boundsRevision: 0 }]) assert.throws(() => sessionAction(action));
  for (const action of [{ kind: "fork", state: 0, ordinal: 2, boundsRevision: 1 }, { kind: "next-configuration", ordinal: 1, boundsRevision: 0 }, { kind: "trace-length", value: 4 }]) assert.deepEqual(sessionAction(action), action);
  assert.equal(sessionSolutions({ end: "ready", stdout: "No more traces found. Try increasing the scopes.\nAlloy> ", stderr: "" }, 0).outcome, "infeasible-within-bounds");
  assert.equal(sessionSolutions({ end: "ready", stdout: "Alloy> ", stderr: "The model is unsatisfiable within the scopes. No source-mapped unsat core is available for an explanation or near-miss.\n" }, 0).outcome, "infeasible-within-bounds");
  assert.equal(sessionSolutions({ end: "ready", stdout: "No more traces found.\nZ3> ", stderr: "" }, 2).outcome, "exhausted");
  assert.equal(sessionSolutions({ end: "ready", stdout: "No other configuration within the scopes.\nZ3> ", stderr: "" }, 2).outcome, "protocol-error");
});
