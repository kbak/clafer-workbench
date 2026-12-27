import { test } from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { runProcess } from "../server/process.ts";
import type { RawOutput } from "../src/toolchain/contract.ts";

// [utest->req~native-process~1]
test("process output preserves split UTF-8 and literal arguments without a shell", async () => {
  const events: RawOutput[] = [];
  const value = "$(touch not-a-command); 🚲";
  const script = "const b=Buffer.from(process.argv[1]); process.stdout.write(b.subarray(0,b.length-2)); setTimeout(()=>{process.stdout.write(b.subarray(b.length-2));process.stderr.write('diagnostic')},10)";
  const result = await runProcess(process.execPath, ["-e", script, value], { cwd: tmpdir(), onOutput: e => events.push(e) });
  assert.equal(result.end, "exited");
  assert.equal(result.code, 0);
  assert.equal(result.stdout, value);
  assert.equal(result.stderr, "diagnostic");
  assert.equal(events.filter(e => e.stream === "stdout").map(e => e.text).join(""), value);
  assert.deepEqual(events.map(e => e.sequence), events.map((_, i) => i));
});

// [utest->req~native-process~1]
test("cancel a running process, escalate an ignored termination and retain output", { timeout: 5000 }, async () => {
  const controller = new AbortController();
  const result = await runProcess(process.execPath, ["-e", "process.on('SIGTERM',()=>{}); console.log('ready'); setInterval(()=>{},1000)"], {
    cwd: tmpdir(), signal: controller.signal,
    onOutput: e => { if (e.text.includes("ready")) controller.abort(); },
  });
  assert.equal(result.end, "cancelled");
  assert.equal(result.stdout, "ready\n");
  if (process.platform !== "win32") assert.equal(result.signal, "SIGKILL");
});

// [utest->req~native-process~1]
test("deadline, output budget, startup failure and pre-abort stay distinct", async () => {
  const deadline = await runProcess(process.execPath, ["-e", "setInterval(()=>{},1000)"], { cwd: tmpdir(), timeoutMs: 100 });
  assert.equal(deadline.end, "timed-out");
  const budget = await runProcess(process.execPath, ["-e", "process.stdout.write('x'.repeat(2000))"], { cwd: tmpdir(), maxOutputBytes: 100 });
  assert.equal(budget.end, "output-limit");
  assert.equal(budget.stdout, "x".repeat(100));
  const missing = await runProcess("/nonexistent/clafer-workbench-test-executable", [], { cwd: tmpdir() });
  assert.equal(missing.end, "spawn-error");
  const aborted = await runProcess("/nonexistent/clafer-workbench-test-executable", [], { cwd: tmpdir(), signal: AbortSignal.abort() });
  assert.equal(aborted.end, "cancelled");
});

// [utest->req~native-process~1]
test("an output subscriber failure stops its process rather than escaping the event loop", async () => {
  const result = await runProcess(process.execPath, ["-e", "console.log('ready'); setInterval(()=>{},1000)"], {
    cwd: tmpdir(), onOutput: () => { throw new Error("subscriber failed"); },
  });
  assert.equal(result.end, "consumer-error");
  assert.match(result.stdout, /ready/);
  assert.match(result.error!, /subscriber failed/);
});
