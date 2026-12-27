import { test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { ClaferToolchain, installationFromRoot } from "../server/toolchain.ts";
import { SolverSessions } from "../server/sessions.ts";
const root = process.env.CLAFER_TOOLCHAIN_ROOT;
if (!root) throw new Error('Limit checks require the pinned native toolchain');
const native = new ClaferToolchain(installationFromRoot(root));
// [utest->req~search-limits~1]
test('native Z3 encoding deadline is retained as encoding interruption, not an infeasible or complete front', async t => {
  const text = 'Root\n' + Array.from({ length: 120 }, (_, i) => `  f${i} ?`).join('\n') + '\n<< max #Root.f0 >>\n';
  const sessions = new SolverSessions({ client: native }); t.after(() => sessions.close());
  const sessionId = crypto.randomUUID();
  sessions.start('owner', { sessionId, requestId: crypto.randomUUID(), source: { documentId: 'limits', revision: 0, entry: 'model.cfr', files: { 'model.cfr': text } }, settings: { tool: 'optimize', backend: 'z3', scope: 1, limit: 1, encodingTimeoutMs: 1, solverTimeoutMs: 30000 } });
  const until = Date.now() + 30000; while (sessions.poll('owner', sessionId, 0).snapshot.state !== 'closed' && Date.now() < until) await delay(10);
  const { snapshot, events } = sessions.poll('owner', sessionId, 0);
  assert.equal(snapshot.state, 'closed'); assert.equal(snapshot.generation.outcome, 'inconclusive');
  assert.equal(snapshot.generation.interruption?.kind, 'encoding-timeout'); assert.equal(snapshot.generation.interruption?.stage, 'startup');
  assert.match(snapshot.generation.interruption!.diagnostic!, /encoding timeout reached before solver search/);
  assert.equal(snapshot.generation.records, 0); assert.ok(events.some(e => e.kind === 'output' && /encoding timeout/.test(e.output.text)));
  assert.throws(() => sessions.action('owner', sessionId, crypto.randomUUID(), { kind: 'optimize' }), /closed/);
});
