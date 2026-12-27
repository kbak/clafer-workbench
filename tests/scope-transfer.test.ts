import { test } from "node:test";
import assert from "node:assert/strict";
import { matchScopes } from "../src/sessions/scope-transfer.ts";
import type { Declaration, DeclarationMetadata, EffectiveBounds } from "../src/sessions/contract.ts";
const d = (uid: string, path: string[], abstract = false): Declaration => ({ uid, path, abstract });
const metadata = (...declarations: Declaration[]): DeclarationMetadata => ({ declarations, error: null });
const bounds = (named: Record<string, number>): EffectiveBounds => ({ defaultScope: 1, named, integers: null });

// [utest->req~session-scope-transfer~1]
test("structured paths survive UID reassignment, delimiter collisions and input ordering", () => {
  const old = [d("a", ["a__b"]), d("b", ["a", "b"]), d("c", ["Left", "item"]), d("d", ["Right", "item"]), d("__proto__", ["__proto__"])];
  for (const backend of ["choco", "alloy", "z3"] as const) for (let shift = 0; shift < old.length; shift++) {
    const current = old.map((item, i) => ({ ...item, uid: `new${i}` }));
    const reordered = [...current.slice(shift), ...current.slice(0, shift)].reverse();
    const result = matchScopes(backend, metadata(...old), bounds(Object.fromEntries(old.map((item, i) => [item.uid, i]))),
      metadata(...reordered), bounds(Object.fromEntries(current.map(item => [item.uid, 2]))));
    assert.deepEqual(result.matched.map(m => [m.previous.uid, m.current.uid, m.requested]),
      old.map((item, i) => [item.uid, `new${i}`, backend === "alloy" ? Math.max(i, 2) : i]));
    assert.equal(result.omitted.length, 0); assert.equal(result.added.length, 0);
  }
});

// [utest->req~session-scope-transfer~1]
test("removed, ambiguous, changed-kind and native-only scopes cannot silently retarget", () => {
  const before = metadata(d("old", ["gone"]), d("kind", ["Kind"], true), d("amb1", ["same"]), d("amb2", ["same"]), d("many", ["many"]), d("absent", ["absent"]));
  const after = metadata(d("old", ["new"]), d("kind", ["Kind"]), d("amb", ["same"]), d("many1", ["many"]), d("many2", ["many"]), d("absent", ["absent"]));
  const result = matchScopes("choco", before, bounds({ old: 9, kind: 2, amb1: 3, amb2: 4, many: 5, absent: 6, root: 1 }), after, bounds({ old: 1, kind: 1, amb: 1, many1: 1, many2: 1 }));
  assert.deepEqual(result.matched, []);
  assert.deepEqual(result.omitted.map(m => m.reason), ["removed-or-changed-kind", "removed-or-changed-kind", "ambiguous-path", "ambiguous-path", "ambiguous-path", "unavailable-new-bound", "unmapped-native-scope"]);
  assert.equal(result.added.length, 5);
  assert.throws(() => matchScopes("z3", { declarations: [], error: "unavailable" }, bounds({}), after, bounds({})), /unavailable/);
  assert.throws(() => matchScopes("z3", metadata(d("same", ["a"]), d("same", ["b"])), bounds({}), after, bounds({})), /Repeated declaration UID/);
});
