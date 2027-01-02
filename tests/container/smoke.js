// Run by scripts/container-smoke.ts inside the image; uses only built-in modules.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { access, constants } from "node:fs/promises";

const [revision, languageRevision, version] = process.argv.slice(2);
assert.ok(revision && languageRevision && version, "Expected toolchain pins are required");
const basePath = process.env.WORKBENCH_BASE_PATH ?? "";
const origin = `http://127.0.0.1:${process.env.WORKBENCH_PORT ?? "4173"}`;
const base = `${origin}${basePath}`;
async function get(route) {
  const response = await fetch(`${base}${route}`, { signal: AbortSignal.timeout(5000) });
  assert.equal(response.status, 200, `${route}: ${await response.clone().text()}`);
  return response;
}

// [utest->req~deployment-rollout~1]
assert.notEqual(process.getuid(), 0, "The packaged service must run as non-root");
await assert.rejects(access(process.env.CLAFER_TOOLCHAIN_ROOT, constants.W_OK), { code: /^(EACCES|EROFS)$/ });
const health = await (await get("/api/health")).json();
assert.equal(health.status, "ok");
assert.equal(health.basePath, basePath);
const reported = await (await get("/api/version")).json();
assert.equal(reported.workbench.name, "clafer-workbench");
assert.equal(reported.basePath, basePath);
assert.equal(reported.toolchain.revision, revision);
assert.equal(reported.toolchain.languageRevision, languageRevision);
assert.equal(reported.toolchain.version, version);
const expectedVersion = new RegExp(`\\bv${version.replaceAll(".", "\\.")}(?:\\.|\\s|$)`);
assert.match(reported.toolchain.compiler, expectedVersion);
assert.match(reported.toolchain.solver, expectedVersion);
for (const route of ["/ClaferIDE/", "/ClaferConfigurator/", "/ClaferMooVisualizer/"]) {
  assert.match(await (await get(route)).text(), /<title>Clafer Workbench<\/title>/);
}
await get("/assets/main.js");
await get("/assets/main.css");

const owner = randomUUID();
const source = { documentId: "container-smoke", revision: 1, entry: "model.cfr",
  files: { "model.cfr": "Device\n  port -> integer = 3\n" } };
async function operation(route, options) {
  const requestId = randomUUID();
  const response = await fetch(`${base}${route}`, {
    method: "POST", signal: AbortSignal.timeout(30_000),
    headers: { "Content-Type": "application/json", "X-Workbench-Session": owner },
    body: JSON.stringify({ requestId, source, ...options }),
  });
  assert.equal(response.status, 200);
  const events = (await response.text()).trim().split("\n").map(line => JSON.parse(line));
  assert.equal(events[0].type, "started");
  assert.equal(events[0].requestId, requestId);
  const terminal = events.at(-1);
  assert.equal(terminal.type, "result", JSON.stringify(terminal));
  assert.equal(terminal.value.identity.documentId, source.documentId);
  assert.equal(terminal.value.identity.revision, source.revision);
  assert.equal(terminal.value.process.code, 0, terminal.value.process.stderr);
  return terminal.value;
}

// [utest->req~deployment-rollout~1]
const compiled = await operation("/api/compile", { format: "json" });
assert.ok(compiled.artifact, "Compilation must produce an artifact");
assert.match(compiled.artifact, /Device/);
assert.match(compiled.artifact, /port/);
// Z3 also checks native-library extraction/loading on the writable temp mount.
for (const backend of ["choco", "z3"]) {
  const solved = await operation("/api/solve", { settings: { backend, tool: "ide", limit: 2, scope: 1 } });
  assert.equal(solved.observedBackend, backend);
  assert.deepEqual(solved.outcome, { kind: "exhausted", count: 1 });
  assert.equal(solved.records.length, 1);
  assert.match(solved.records[0].json, /"ident"\s*:\s*"port"[^}]*"value"\s*:\s*3/);
}
console.log("Health, pinned versions, legacy pages/assets, compilation and native solving passed.");
