import { test } from "node:test";
import assert from "node:assert/strict";
import { searchInterruption, interruptionSummary } from "../src/sessions/interruption.ts";
import { solveOutcome } from "../src/toolchain/protocol.ts";

// [utest->req~search-limits~1]
test('native limit diagnostics distinguish encoding, solver checks, unknown and the host deadline without reading JSON values as messages', () => {
  const parse = (stderr: string, end = "ready", stdout = "") => searchInterruption({ stderr, end, stdout }, "inconclusive", "search");
  const solver = 'Z3 search is inconclusive: UNKNOWN: timeout (default optimization solver-check timeout=10000 ms). Pass --timeout <ms>; this is not a limit on total encoding or enumeration time.';
  assert.equal(parse(solver)?.kind, 'solver-timeout');
  assert.deepEqual(solveOutcome({ end: 'exited', code: 1, signal: null, stdout: '', stderr: solver }, 0, 10, false), { kind: 'inconclusive', phase: 'solving' });
  assert.equal(parse(solver.replace('timeout (default', 'canceled (default'))?.kind, 'solver-timeout');
  assert.equal(parse('Exception in thread "main" org.clafer.z3.Z3Backend$Inconclusive: encoding timeout reached before solver search'), null, 'a missing native diagnostic prefix is not guessed');
  const encoding = 'Exception in thread "main" org.clafer.z3.Z3Backend$Inconclusive: Z3 search is inconclusive: encoding timeout reached before solver search';
  assert.equal(parse(encoding)?.kind, 'encoding-timeout'); assert.equal(parse(encoding)?.diagnostic, encoding.split(': ').slice(1).join(': '));
  assert.deepEqual(solveOutcome({ end: 'exited', code: 1, signal: null, stdout: '', stderr: encoding }, 0, 10, false), { kind: 'inconclusive', phase: 'encoding' });
  assert.equal(parse('Z3 search is inconclusive: UNKNOWN: resource limits')?.kind, 'solver-unknown');
  assert.equal(parse('Z3 encoding deadline exceeded')?.kind, 'encoding-timeout');
  assert.equal(parse(solver, 'timed-out')?.kind, 'command-timeout', 'the host deadline is authoritative even if a prior diagnostic exists');
  assert.equal(parse('', 'ready', JSON.stringify({ elements: [], value: solver })), null);
  assert.equal(searchInterruption({ end: 'ready', stdout: '', stderr: solver }, 'instances', 'search'), null, 'no interruption is inferred for an accepted instance');
  assert.match(interruptionSummary(searchInterruption({ end: 'timed-out', stdout: '', stderr: '' }, null, 'imports'))!, /capturing imports/);
  assert.match(interruptionSummary({ kind: 'killed', stage: 'shutdown' })!, /Killed while closing/);
  assert.match(interruptionSummary({ kind: 'cancelled', stage: 'shutdown' })!, /Cancelled while closing/);
  for (const end of ['cancelled', 'killed', 'output-limit']) assert.equal(parse('', end)?.kind, end);
});
