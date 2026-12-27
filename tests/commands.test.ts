import { test } from "node:test";
import assert from "node:assert/strict";
import { BACKENDS, compilerArguments, defaults, solverArguments, replArguments } from "../src/toolchain/commands.ts";

// [utest->req~native-commands~1]
test("legacy workspace defaults and supported backend controls are explicit", () => {
  assert.equal(defaults("ide", "choco").scope, 1);
  assert.equal(defaults("configure", "choco").limit, 10);
  assert.equal(defaults("optimize", "choco").scope, 25);
  assert.equal(defaults("ide", "choco").maxInt, 127);
  assert.equal(defaults("ide", "alloy").maxInt, 31);
  assert.equal(defaults("ide", "z3").maxInt, undefined);
  assert.equal(defaults("ide", "auto").maxInt, undefined);
  assert.equal(defaults("optimize", "auto").maxInt, 127);
  assert.equal(BACKENDS.alloy.optimize, false);
});

// [utest->req~native-commands~1]
test("commands preserve literal paths and delegate Auto to the native tool", () => {
  const file = "/a path/model '$(touch injected)'.cfr";
  const args = solverArguments(file, "/a path", defaults("ide", "auto"));
  assert.equal(args[1], "auto");
  assert.equal(args[3], file);
  assert.ok(args.includes("--json"));
  assert.ok(!args.includes("--maxint"));
  assert.ok(!args.includes("--repl"));
  assert.ok(compilerArguments(file, "/a path", "json").includes(file));
});

// [utest->req~native-commands~1]
test("reject unsupported and malformed settings before invoking a solver", () => {
  const base = defaults("ide", "choco");
  for (const limit of [0, -1, 1.5, NaN, Infinity, 2147483648]) {
    assert.throws(() => solverArguments("m.cfr", ".", { ...base, limit }));
  }
  assert.throws(() => solverArguments("m.cfr", ".", { ...base, traceLength: 2 }));
  assert.throws(() => solverArguments("m.cfr", ".", { ...base, solverTimeoutMs: 1 }));
  assert.throws(() => solverArguments("m.cfr", ".", { ...base, backend: "z3" }));
  assert.throws(() => solverArguments("m.cfr", ".", { ...base, backend: "alloy", tool: "optimize" }));
  assert.throws(() => solverArguments("m.cfr", ".", { ...base, scope: 0 }));
  assert.throws(() => solverArguments("m.cfr", ".", { ...base, minInt: 10, maxInt: 2 }));
  assert.throws(() => solverArguments("m.cfr", ".", { backend: "alloy", tool: "configure", limit: 10, traceLength: 2 }));
  const args = solverArguments("m.cfr", ".", { backend: "alloy", tool: "configure", limit: 10 });
  assert.equal(args[args.indexOf("--tl") + 1], "1");
});

// [utest->req~session-source~1]
// [utest->req~native-commands~1]
test("interactive arguments retain backend settings without a finite process limit", () => {
  const configuration = replArguments("m.cfr", ".", defaults("configure", "alloy"));
  assert.ok(configuration.includes("--repl")); assert.ok(!configuration.includes("-n"));
  assert.equal(configuration[configuration.indexOf("--tl") + 1], "1");
  const zero = replArguments("m.cfr", ".", { ...defaults("ide", "z3"), scope: 0 });
  assert.equal(zero[zero.indexOf("--scope") + 1], "0");
  for (const backend of ["auto", "choco", "alloy"] as const) {
    assert.throws(() => replArguments("m.cfr", ".", { ...defaults("ide", backend), scope: 0 }));
  }
  const optimization = replArguments("m.cfr", ".", defaults("optimize", "choco"));
  assert.ok(optimization.includes("--moo")); assert.ok(optimization.includes("--repl")); assert.ok(!optimization.includes("-n"));
});

// [utest->req~native-commands~1]
// [utest->req~configuration-batches~1]
test("static configuration omits inferred trace bounds while native temporal models retain length one", () => {
  for (const backend of ["auto", "choco", "alloy", "z3"] as const) {
    const settings = defaults("configure", backend);
    assert.ok(!solverArguments("m.cfr", ".", settings, undefined, false).includes("--tl"));
    assert.ok(!replArguments("m.cfr", ".", settings, false).includes("--tl"));
    if (backend === "choco") continue;
    for (const temporal of [true, undefined]) for (const args of [solverArguments("m.cfr", ".", settings, undefined, temporal), replArguments("m.cfr", ".", settings, temporal)]) {
      assert.equal(args[args.indexOf("--tl") + 1], "1"); assert.equal(args[1], backend);
    }
  }
});
