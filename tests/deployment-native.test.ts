import { test } from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import path from "node:path";
import { startService } from "../server/http.ts";
import { ClaferToolchain, installationFromRoot } from "../server/toolchain.ts";
import { TOOLCHAIN } from "../src/toolchain/contract.ts";
import type { AnalysisClient } from "../src/workspace/operations.ts";

function httpRequest(
  url: string,
  options: { method?: string; headers?: Record<string, string>; body?: string } = {},
): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; text: string }> {
  return new Promise((resolve, reject) => {
    const req = request(url, { method: options.method ?? "GET", headers: options.headers }, res => {
      const chunks: Buffer[] = [];
      res.on("data", chunk => chunks.push(chunk));
      res.on("end", () => resolve({
        status: res.statusCode ?? 0,
        headers: res.headers,
        text: Buffer.concat(chunks).toString("utf8"),
      }));
    });
    req.on("error", reject);
    if (options.body !== undefined) req.write(options.body);
    req.end();
  });
}

// [utest->req~deployment-rollout~1]
test("prefixed service reports live health, verified 0.7.0 toolchain versions and reverse-proxy compatibility routes", async () => {
  const root = process.env.CLAFER_TOOLCHAIN_ROOT;
  if (!root) throw new Error("The pinned native toolchain is required");
  const service = await startService({
    client: new ClaferToolchain(installationFromRoot(root)),
    assets: path.resolve("dist"),
    basePath: "/clafer",
    allowedOrigins: ["https://clafer.example.org"],
    maxConcurrentJobs: 2,
    sessions: { maxActive: 2, maxRetained: 4 },
  });
  try {
    // Unprefixed route fails cleanly when mounted under a deployment basePath.
    assert.equal((await fetch(`${service.origin}/api/health`)).status, 404);

    // Health GET and HEAD under configured basePath.
    const healthRes = await fetch(`${service.baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json() as {
      status: string;
      serviceId: string;
      basePath: string;
      sessions: { active: number; retained: number; maxActive: number; maxRetained: number; leaseMs: number };
      jobs: { active: number; max: number };
    };
    assert.equal(health.status, "ok");
    assert.match(health.serviceId, /^[\da-f-]{36}$/);
    assert.equal(health.basePath, "/clafer");
    assert.equal(health.sessions.active, 0);
    assert.equal(health.sessions.retained, 0);
    assert.equal(health.sessions.maxActive, 2);
    assert.equal(health.sessions.maxRetained, 4);
    assert.deepEqual(health.jobs, { active: 0, max: 2 });

    const healthHead = await fetch(`${service.baseUrl}/api/health`, { method: "HEAD" });
    assert.equal(healthHead.status, 200);
    assert.equal(await healthHead.text(), "");

    // Version GET and HEAD report verified pinned 0.7.0 compiler and solver strings.
    const versionRes = await fetch(`${service.baseUrl}/api/version`);
    assert.equal(versionRes.status, 200);
    const version = await versionRes.json() as {
      workbench: { name: string; version: string };
      basePath: string;
      toolchain: {
        version: string;
        repository: string;
        revision: string;
        languageRevision: string;
        compiler: string;
        solver: string;
      };
    };
    assert.equal(version.workbench.name, "clafer-workbench");
    assert.ok(version.workbench.version.length > 0);
    assert.equal(version.basePath, "/clafer");
    assert.equal(version.toolchain.version, TOOLCHAIN.version);
    assert.equal(version.toolchain.repository, TOOLCHAIN.repository);
    assert.equal(version.toolchain.revision, TOOLCHAIN.revision);
    assert.equal(version.toolchain.languageRevision, TOOLCHAIN.languageRevision);
    const expectedVersion = new RegExp(`\\bv${TOOLCHAIN.version.replaceAll(".", "\\.")}(?:\\.|\\s|$)`);
    assert.match(version.toolchain.compiler, expectedVersion);
    assert.match(version.toolchain.solver, expectedVersion);

    const versionHead = await fetch(`${service.baseUrl}/api/version`, { method: "HEAD" });
    assert.equal(versionHead.status, 200);
    assert.equal(await versionHead.text(), "");

    // Trusted reverse-proxy Host/Origin works across legacy entry routes, HEAD probes and bundled load-url handoffs.
    const proxyHeaders = { Host: "clafer.example.org", Origin: "https://clafer.example.org" };
    const headIde = await httpRequest(`${service.baseUrl}/ClaferIDE/`, { method: "HEAD", headers: proxyHeaders });
    assert.equal(headIde.status, 200);
    assert.equal(headIde.text, "");

    for (const legacyPath of ["/ClaferIDE/", "/ClaferConfigurator/", "/ClaferMooVisualizer/"]) {
      const page = await httpRequest(`${service.baseUrl}${legacyPath}`, { headers: proxyHeaders });
      assert.equal(page.status, 200, `Expected 200 for ${legacyPath}`);
      assert.ok(page.text.includes('<meta name="workbench-base" content="/clafer">'));
    }

    const headExample = await httpRequest(`${service.baseUrl}/ide/Examples/Bike.cfr`, { method: "HEAD", headers: proxyHeaders });
    assert.equal(headExample.status, 200);
    assert.equal(headExample.text, "");

    const sessionId = crypto.randomUUID();
    const loadUrl = await httpRequest(`${service.baseUrl}/api/load-url`, {
      method: "POST",
      headers: {
        ...proxyHeaders,
        "Content-Type": "application/json",
        "X-Workbench-Session": sessionId,
      },
      body: JSON.stringify({
        requestId: crypto.randomUUID(),
        url: "https://clafer.example.org/clafer/ide/Examples/Bike.cfr",
      }),
    });
    assert.equal(loadUrl.status, 200);
    const loadEvents = loadUrl.text.trim().split("\n").map(line => JSON.parse(line));
    assert.equal(loadEvents.at(-1).type, "result");
    assert.equal(loadEvents.at(-1).value.entry, "Bike.cfr");
    assert.ok(loadEvents.at(-1).value.files["Bike.cfr"].length > 0);

    // Foreign untrusted Host and Origin remain strictly rejected.
    const evilHost = await httpRequest(`${service.baseUrl}/api/health`, { headers: { Host: "evil.example" } });
    assert.equal(evilHost.status, 403);
    const evilOrigin = await httpRequest(`${service.baseUrl}/ClaferIDE/`, {
      headers: { Host: "clafer.example.org", Origin: "https://evil.example" },
    });
    assert.equal(evilOrigin.status, 403);
  } finally {
    await service.close();
  }
});

// [utest->req~deployment-rollout~1]
test("health endpoint reflects live solver sessions and configured concurrent job limits", async () => {
  const root = process.env.CLAFER_TOOLCHAIN_ROOT;
  if (!root) throw new Error("The pinned native toolchain is required");
  const service = await startService({
    client: new ClaferToolchain(installationFromRoot(root)),
    assets: path.resolve("dist"),
    basePath: "/clafer",
    sessions: { maxActive: 2, maxRetained: 4 },
  });
  try {
    const owner = crypto.randomUUID();
    const headers = { "Content-Type": "application/json", "X-Workbench-Session": owner };
    const hello = await (await fetch(`${service.baseUrl}/api/session/hello`, { method: "POST", headers, body: "{}" })).json() as { serviceId: string };
    const solverId = crypto.randomUUID();
    const startRes = await fetch(`${service.baseUrl}/api/session/start`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        serviceId: hello.serviceId,
        sessionId: solverId,
        requestId: crypto.randomUUID(),
        source: { documentId: "doc-health", revision: 1, entry: "model.cfr", files: { "model.cfr": "A ?\n" } },
        settings: { backend: "choco", tool: "ide", scope: 1, limit: 1, scopeStrategy: "none" },
      }),
    });
    assert.equal(startRes.status, 202, await startRes.clone().text());

    const waitState = async (wanted: Set<string>) => {
      let after = 0;
      const deadline = Date.now() + 20_000;
      while (Date.now() < deadline) {
        const pollRes = await fetch(`${service.baseUrl}/api/session/poll`, {
          method: "POST",
          headers,
          body: JSON.stringify({ serviceId: hello.serviceId, sessionId: solverId, after }),
        });
        assert.equal(pollRes.status, 200, await pollRes.clone().text());
        const poll = await pollRes.json() as { snapshot: { state: string }; cursor: number };
        after = poll.cursor;
        if (wanted.has(poll.snapshot.state)) return poll.snapshot.state;
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      throw new Error(`Timed out waiting for session state in ${[...wanted].join(", ")}`);
    };

    assert.equal(await waitState(new Set(["ready"])), "ready");
    const activeHealth = await (await fetch(`${service.baseUrl}/api/health`)).json() as { sessions: { active: number; retained: number } };
    assert.equal(activeHealth.sessions.active, 1);
    assert.equal(activeHealth.sessions.retained, 1);

    const quitRes = await fetch(`${service.baseUrl}/api/session/action`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        serviceId: hello.serviceId,
        sessionId: solverId,
        requestId: crypto.randomUUID(),
        action: { kind: "quit" },
      }),
    });
    assert.equal(quitRes.status, 202);
    assert.equal(await waitState(new Set(["closed"])), "closed");

    const closedHealth = await (await fetch(`${service.baseUrl}/api/health`)).json() as { sessions: { active: number; retained: number } };
    assert.equal(closedHealth.sessions.active, 0);
    assert.equal(closedHealth.sessions.retained, 1);
  } finally {
    await service.close();
  }

  // Configured maxConcurrentJobs is enforced and tracked live by /api/health.
  const signals: AbortSignal[] = [];
  const blockingClient: AnalysisClient = {
    compile: async (_source, _format, options) => {
      signals.push(options.signal);
      await new Promise<void>(resolve => options.signal.addEventListener("abort", () => resolve(), { once: true }));
      throw new Error("Aborted");
    },
    solve: async () => { throw new Error("Unexpected solve"); },
  };
  const bounded = await startService({ client: blockingClient, assets: path.resolve("dist"), maxConcurrentJobs: 2 });
  const responses: Response[] = [];
  try {
    const headers = { "Content-Type": "application/json", "X-Workbench-Session": crypto.randomUUID() };
    const post = () => fetch(`${bounded.origin}/api/compile`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        requestId: crypto.randomUUID(),
        source: { documentId: "doc", revision: 0, entry: "model.cfr", files: { "model.cfr": "A\n" } },
      }),
    });
    responses.push(await post(), await post());
    const busyHealth = await (await fetch(`${bounded.origin}/api/health`)).json() as { jobs: { active: number; max: number } };
    assert.deepEqual(busyHealth.jobs, { active: 2, max: 2 });

    const rejected = await post();
    assert.equal(rejected.status, 429);
    assert.match(await rejected.text(), /2 operations are already active/);
  } finally {
    await Promise.all(responses.map(response => response.body!.cancel()));
    await bounded.close();
  }
});

// [utest->req~deployment-rollout~1]
// [utest->req~shell-transport~1]
test("allowedModelUrls permits configured private Wiki prefixes with per-hop redirect checks and clients handle non-JSON proxy errors", async () => {
  const { createServer } = await import("node:http");
  const { NativeClient } = await import("../src/client/native-client.ts");
  const wiki = createServer((req, res) => {
    if (req.url === "/clafer/Model.CFR") {
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("WikiModel\n  opt ?\n");
    } else if (req.url === "/clafer/redirect-ok") {
      res.writeHead(302, { Location: "/clafer/Model.CFR" });
      res.end();
    } else if (req.url === "/clafer/redirect-escape") {
      res.writeHead(302, { Location: "/secret/private.cfr" });
      res.end();
    } else if (req.url === "/clafer/page.html") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end("<html>not a model</html>");
    } else if (req.url === "/api/compile") {
      res.writeHead(502, { "Content-Type": "text/html" });
      res.end("<html><body>502 Bad Gateway</body></html>");
    } else {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end("Secret\n");
    }
  });
  await new Promise<void>(resolve => wiki.listen(0, "127.0.0.1", resolve));
  const addr = wiki.address();
  assert.ok(addr && typeof addr !== "string");
  const wikiOrigin = `http://127.0.0.1:${addr.port}`;

  const client: AnalysisClient = {
    compile: async () => { throw new Error("unused"); },
    solve: async () => { throw new Error("unused"); },
  };
  const service = await startService({
    client,
    assets: path.resolve("dist"),
    allowedModelUrls: [`${wikiOrigin}/clafer/`],
  });
  try {
    const loadUrl = async (url: string) => {
      const res = await fetch(`${service.origin}/api/load-url`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Workbench-Session": crypto.randomUUID() },
        body: JSON.stringify({ requestId: crypto.randomUUID(), url }),
      });
      const lines = (await res.text()).trim().split("\n").map(line => JSON.parse(line));
      return lines.at(-1);
    };

    const ok = await loadUrl(`${wikiOrigin}/clafer/Model.CFR`);
    assert.equal(ok.type, "result");
    assert.equal(ok.value.entry, "Model.CFR");
    assert.equal(ok.value.files["Model.CFR"], "WikiModel\n  opt ?\n");

    const okRedirect = await loadUrl(`${wikiOrigin}/clafer/redirect-ok`);
    assert.equal(okRedirect.type, "result");
    assert.equal(okRedirect.value.entry, "Model.CFR");

    const blockedPrefix = await loadUrl(`${wikiOrigin}/secret/private.cfr`);
    assert.equal(blockedPrefix.type, "error");
    assert.match(blockedPrefix.message, /WORKBENCH_ALLOWED_MODEL_URLS/);

    const blockedRedirect = await loadUrl(`${wikiOrigin}/clafer/redirect-escape`);
    assert.equal(blockedRedirect.type, "error");
    assert.match(blockedRedirect.message, /Redirect target is not permitted/);

    const blockedHtml = await loadUrl(`${wikiOrigin}/clafer/page.html`);
    assert.equal(blockedHtml.type, "error");
    assert.match(blockedHtml.message, /HTML, JSON or XML/);

    // NativeClient surfaces clean HTTP status error on non-JSON 502 HTML from a reverse proxy.
    const nc = new NativeClient(wikiOrigin, crypto.randomUUID());
    await assert.rejects(
      nc.compile({ documentId: "d", revision: 0, entry: "A.CFR", files: { "A.CFR": "A\n" } }, "html", { signal: new AbortController().signal, onOutput: () => {} }),
      /Request failed \(502/,
    );
  } finally {
    await service.close();
    await new Promise<void>(resolve => wiki.close(() => resolve()));
  }
});

// [utest->req~deployment-rollout~1]
// [utest->req~source-imports~1]
test("allowedModelUrls carries policy through Compile, Run, persistent sessions and model-only load for allowlisted relative imports", async () => {
  const root = process.env.CLAFER_TOOLCHAIN_ROOT;
  if (!root) throw new Error("The pinned native toolchain is required");
  const { createServer } = await import("node:http");
  const { NativeClient } = await import("../src/client/native-client.ts");

  let leafCost = 3;
  let wikiRequests = 0;
  const wiki = createServer((req, res) => {
    wikiRequests++;
    if (req.url === "/clafer/Main.cfr") {
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("//# OPTIONS --import Child.cfr\nDevice : Child\n<< min Device.cost >>\n");
    } else if (req.url === "/clafer/Child.cfr") {
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("//# OPTIONS --import sub/Leaf.cfr\nabstract Child : Leaf\n");
    } else if (req.url === "/clafer/sub/Leaf.cfr") {
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
      res.end(`abstract Leaf\n  cost -> integer = ${leafCost}\n`);
    } else if (req.url === "/clafer/RedirectMain.cfr") {
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("//# OPTIONS --import redir-child.cfr\nDevice : Child\n");
    } else if (req.url === "/clafer/redir-child.cfr") {
      res.writeHead(302, { Location: "/clafer/Child.cfr" });
      res.end();
    } else if (req.url === "/clafer/sub/Back.cfr") {
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("//# OPTIONS --import ../Child.cfr\nDevice : Child\n");
    } else if (req.url === "/clafer/BrokenMain.cfr") {
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("//# OPTIONS --import broken.cfr\nDevice : Broken\n");
    } else if (req.url === "/clafer/broken.cfr") {
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("abstract Broken\n  [ missing ]\n");
    } else {
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("not found");
    }
  });
  await new Promise<void>(resolve => wiki.listen(0, "127.0.0.1", resolve));
  const addr = wiki.address();
  assert.ok(addr && typeof addr !== "string");
  const wikiOrigin = `http://127.0.0.1:${addr.port}`;

  const service = await startService({
    client: new ClaferToolchain(installationFromRoot(root)),
    assets: path.resolve("dist"),
    allowedModelUrls: [`${wikiOrigin}/clafer/`],
  });
  try {
    const owner = crypto.randomUUID();
    const client = new NativeClient(service.origin, owner);
    const runOpts = () => ({ signal: new AbortController().signal, onOutput: () => {} });

    // 1. Load entry model through /api/load-url and verify importBase retention.
    const loaded = await client.loadSourceUrl(`${wikiOrigin}/clafer/Main.cfr`, runOpts());
    assert.equal(loaded.entry, "Main.cfr");
    assert.equal(loaded.importBase, `${wikiOrigin}/clafer/Main.cfr`);
    const source = {
      documentId: "wiki-doc",
      revision: 1,
      entry: loaded.entry,
      files: loaded.files,
      importBase: loaded.importBase,
    };

    // 2. Compile All captures transitive relative imports with original URL identities.
    const compiled = await client.compileAll(source, runOpts());
    assert.equal(compiled.status, "complete", JSON.stringify(compiled.imports));
    assert.ok(compiled.closure);
    const ids = new Set(compiled.closure.files.map(file => file.id));
    assert.deepEqual(ids, new Set([
      "Main.cfr",
      `${wikiOrigin}/clafer/Child.cfr`,
      `${wikiOrigin}/clafer/sub/Leaf.cfr`,
    ]));
    assert.match(compiled.outputs.find(o => o.format === "json")!.artifact!, /Device/);
    assert.match(compiled.outputs.find(o => o.format === "html")!.artifact!, /<!DOCTYPE html>/);

    // 3. Single-format /api/compile also respects WORKBENCH_ALLOWED_MODEL_URLS.
    const single = await client.compile(source, "json", runOpts());
    assert.equal(single.process.code, 0, single.process.stderr);
    assert.match(single.artifact!, /cost/);

    // 4. Cached /api/solve reuses captured closure without refetching mutated remote files.
    leafCost = 9;
    const beforeCachedSolve = wikiRequests;
    const cachedSolve = await client.solve(source, { tool: "ide", backend: "choco", limit: 2 }, { ...runOpts(), imports: compiled.closure });
    assert.equal(wikiRequests, beforeCachedSolve);
    assert.equal(cachedSolve.outcome.kind, "exhausted");
    assert.equal(cachedSolve.closure!.digest, compiled.closure.digest);
    assert.match(cachedSolve.records[0]!.json, /"ident"\s*:\s*"cost"[^}]*"value"\s*:\s*3/);

    // 5. Uncached /api/solve captures updated allowlisted relative imports.
    const freshSolve = await client.solve(source, { tool: "ide", backend: "choco", limit: 2 }, runOpts());
    assert.equal(freshSolve.outcome.kind, "exhausted");
    assert.match(freshSolve.records[0]!.json, /"ident"\s*:\s*"cost"[^}]*"value"\s*:\s*9/);
    assert.ok(freshSolve.closure!.files.some(file => file.id === `${wikiOrigin}/clafer/sub/Leaf.cfr`));

    // 6. Model-only loading (/api/load-model) captures relative imports and retains URL identities.
    const modelOnly = await client.loadModel(source, runOpts());
    assert.equal(modelOnly.status, "loaded", modelOnly.message ?? "");
    assert.ok(modelOnly.closure);
    assert.ok(modelOnly.closure.files.some(file => file.id === `${wikiOrigin}/clafer/Child.cfr`));
    assert.equal(modelOnly.declarations?.objectives?.length, 1);

    // 7. Live persistent session (/api/session/start without prior imports, plus Optimize useCache) honors allowlist.
    const headers = { "Content-Type": "application/json", "X-Workbench-Session": owner };
    const hello = await (await fetch(`${service.origin}/api/session/hello`, { method: "POST", headers, body: "{}" })).json() as { serviceId: string };
    const sessionId = crypto.randomUUID();
    const startRes = await fetch(`${service.origin}/api/session/start`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        serviceId: hello.serviceId,
        sessionId,
        requestId: crypto.randomUUID(),
        useCache: true,
        source,
        settings: { backend: "choco", tool: "optimize", scope: 5, limit: 1, maxInt: 31 },
      }),
    });
    assert.equal(startRes.status, 202, await startRes.clone().text());
    let after = 0;
    const events: { kind: string; closure?: { files: { id: string }[] }; records?: { json: string }[] }[] = [];
    const deadline = Date.now() + 20_000;
    let finalState = "";
    while (Date.now() < deadline) {
      const poll = await (await fetch(`${service.origin}/api/session/poll`, {
        method: "POST",
        headers,
        body: JSON.stringify({ serviceId: hello.serviceId, sessionId, after }),
      })).json() as { snapshot: { state: string; message: string | null }; events: typeof events; cursor: number };
      events.push(...poll.events);
      after = poll.cursor;
      finalState = poll.snapshot.state;
      if (finalState === "closed") break;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.equal(finalState, "closed");
    const importsEvent = events.find(e => e.kind === "imports");
    assert.ok(importsEvent?.closure?.files.some(file => file.id === `${wikiOrigin}/clafer/Child.cfr`));
    const solutionRecords = events.flatMap(e => e.kind === "solutions" ? (e.records ?? []) : []);
    assert.ok(solutionRecords.some(r => /"ident"\s*:\s*"cost"[^}]*"value"\s*:\s*9/.test(r.json)));

    const toSource = (documentId: string, src: { entry: string; files: Readonly<Record<string, string>>; importBase?: string }) => ({
      documentId,
      revision: 0,
      entry: src.entry,
      files: src.files,
      ...(src.importBase !== undefined ? { importBase: src.importBase } : {}),
    });

    // 8. In-policy redirect and in-policy ../ traversal both succeed.
    for (const url of [`${wikiOrigin}/clafer/RedirectMain.cfr`, `${wikiOrigin}/clafer/sub/Back.cfr`]) {
      const entry = await client.loadSourceUrl(url, runOpts());
      const res = await client.compileAll(toSource(`doc-${entry.entry}`, entry), runOpts());
      assert.equal(res.status, "complete", `Expected ${url} to compile: ${res.imports.stderr}`);
    }

    // 9. Compile diagnostics retain the original remote URL identity for imported files.
    const brokenLoaded = await client.loadSourceUrl(`${wikiOrigin}/clafer/BrokenMain.cfr`, runOpts());
    const brokenCompiled = await client.compileAll(toSource("broken-wiki", brokenLoaded), runOpts());
    assert.equal(brokenCompiled.status, "failed");
    assert.ok(brokenCompiled.outputs.some(output =>
      output.diagnostics.some(d => d.file === `${wikiOrigin}/clafer/broken.cfr` && d.line === 2 && d.column === 5)));
  } finally {
    await service.close();
    await new Promise<void>(resolve => wiki.close(() => resolve()));
  }
});

// [utest->req~deployment-rollout~1]
// [utest->req~source-imports~1]
test("allowlisted import capture rejects escaping imports, out-of-policy redirects, HTML and oversized files, and preserves public-only default and cancellation", async () => {
  const root = process.env.CLAFER_TOOLCHAIN_ROOT;
  if (!root) throw new Error("The pinned native toolchain is required");
  const { createServer } = await import("node:http");
  const { NativeClient } = await import("../src/client/native-client.ts");

  let secretHits = 0;
  let childHits = 0;
  const openSlowResponses = new Set<import("node:http").ServerResponse>();
  let resolveSlowRequested!: () => void;
  const slowRequested = new Promise<void>(resolve => { resolveSlowRequested = resolve; });

  const wiki = createServer((req, res) => {
    if (req.url === "/secret/Private.cfr") {
      secretHits++;
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("abstract Private\n");
    } else if (req.url === "/clafer/Child.cfr") {
      childHits++;
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("abstract Child\n");
    } else if (req.url === "/clafer/ValidMain.cfr") {
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("//# OPTIONS --import Child.cfr\nDevice : Child\n");
    } else if (req.url === "/clafer/EscapeRelative.cfr") {
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("//# OPTIONS --import ../secret/Private.cfr\nDevice : Private\n");
    } else if (req.url === "/clafer/EscapeEncoded.cfr") {
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("//# OPTIONS --import %2e%2e/secret/Private.cfr\nDevice : Private\n");
    } else if (req.url === "/clafer/EscapeRedirect.cfr") {
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("//# OPTIONS --import redir-escape.cfr\nDevice : Private\n");
    } else if (req.url === "/clafer/redir-escape.cfr") {
      res.writeHead(302, { Location: "/secret/Private.cfr" });
      res.end();
    } else if (req.url === "/clafer/RedirectNonCfr.cfr") {
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("//# OPTIONS --import redir-txt.cfr\nDevice\n");
    } else if (req.url === "/clafer/redir-txt.cfr") {
      res.writeHead(302, { Location: "/clafer/notes.txt" });
      res.end();
    } else if (req.url === "/clafer/notes.txt") {
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("abstract Notes\n");
    } else if (req.url === "/clafer/HtmlMain.cfr") {
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("//# OPTIONS --import page.cfr\nDevice\n");
    } else if (req.url === "/clafer/page.cfr") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end("<html>not a clafer model</html>");
    } else if (req.url === "/clafer/OversizedMain.cfr") {
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("//# OPTIONS --import huge.cfr\nDevice\n");
    } else if (req.url === "/clafer/huge.cfr") {
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
      const chunk = `${"//".padEnd(64 * 1024 - 1, "a")}\n`;
      for (let i = 0; i < 257; i++) res.write(chunk);
      res.end();
    } else if (req.url === "/clafer/SlowMain.cfr") {
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("//# OPTIONS --import slow.cfr\nDevice\n");
    } else if (req.url === "/clafer/slow.cfr") {
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
      res.flushHeaders();
      openSlowResponses.add(res);
      res.on("close", () => openSlowResponses.delete(res));
      resolveSlowRequested();
    } else {
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("not found");
    }
  });
  await new Promise<void>(resolve => wiki.listen(0, "127.0.0.1", resolve));
  const addr = wiki.address();
  assert.ok(addr && typeof addr !== "string");
  const wikiOrigin = `http://127.0.0.1:${addr.port}`;

  const allowlisted = await startService({
    client: new ClaferToolchain(installationFromRoot(root)),
    assets: path.resolve("dist"),
    allowedModelUrls: [`${wikiOrigin}/clafer/`],
  });
  const publicOnly = await startService({
    client: new ClaferToolchain(installationFromRoot(root)),
    assets: path.resolve("dist"),
  });
  try {
    const client = new NativeClient(allowlisted.origin, crypto.randomUUID());
    const runOpts = () => ({ signal: new AbortController().signal, onOutput: () => {} });
    const toSource = (documentId: string, src: { entry: string; files: Readonly<Record<string, string>>; importBase?: string }) => ({
      documentId,
      revision: 0,
      entry: src.entry,
      files: src.files,
      ...(src.importBase !== undefined ? { importBase: src.importBase } : {}),
    });

    // Escaping relative import is rejected across compileAll, compile, solve and loadModel without contacting /secret/.
    const escapeRel = await client.loadSourceUrl(`${wikiOrigin}/clafer/EscapeRelative.cfr`, runOpts());
    const escapeDoc = toSource("escape-rel", escapeRel);
    const relAll = await client.compileAll(escapeDoc, runOpts());
    assert.equal(relAll.status, "failed");
    assert.equal(relAll.closure, null);
    assert.match(relAll.imports.stderr, /WORKBENCH_ALLOWED_MODEL_URLS/);

    const relSingle = await client.compile(escapeDoc, "json", runOpts());
    assert.equal(relSingle.artifact, null);
    assert.match(relSingle.process.stderr, /WORKBENCH_ALLOWED_MODEL_URLS/);

    const relSolve = await client.solve(escapeDoc, { tool: "ide", backend: "choco", limit: 1 }, runOpts());
    assert.notEqual(relSolve.outcome.kind, "exhausted");
    assert.match(relSolve.process.stderr, /WORKBENCH_ALLOWED_MODEL_URLS/);

    const relLoad = await client.loadModel(escapeDoc, runOpts());
    assert.equal(relLoad.status, "failed");
    assert.match(relLoad.message ?? "", /WORKBENCH_ALLOWED_MODEL_URLS/);

    // Out-of-policy absolute private import and encoded traversal import are rejected without contacting /secret/.
    const absDoc = {
      documentId: "escape-abs",
      revision: 0,
      entry: "Main.cfr",
      files: { "Main.cfr": `//# OPTIONS --import ${wikiOrigin}/secret/Private.cfr\nDevice : Private\n` },
      importBase: `${wikiOrigin}/clafer/Main.cfr`,
    };
    const absAll = await client.compileAll(absDoc, runOpts());
    assert.equal(absAll.status, "failed");
    assert.match(absAll.imports.stderr, /WORKBENCH_ALLOWED_MODEL_URLS/);

    const encLoaded = await client.loadSourceUrl(`${wikiOrigin}/clafer/EscapeEncoded.cfr`, runOpts());
    const encAll = await client.compileAll(toSource("escape-enc", encLoaded), runOpts());
    assert.equal(encAll.status, "failed");
    assert.match(encAll.imports.stderr, /WORKBENCH_ALLOWED_MODEL_URLS/);

    // Redirect escaping the allowed prefix is rejected without following the redirect to /secret/.
    const redirLoaded = await client.loadSourceUrl(`${wikiOrigin}/clafer/EscapeRedirect.cfr`, runOpts());
    const redirAll = await client.compileAll(toSource("escape-redir", redirLoaded), runOpts());
    assert.equal(redirAll.status, "failed");
    assert.match(redirAll.imports.stderr, /redirect target is not permitted by WORKBENCH_ALLOWED_MODEL_URLS/i);
    assert.equal(secretHits, 0);

    // Redirect to non-.cfr, HTML content-type, and > 16 MiB oversized import are rejected cleanly.
    const nonCfrLoaded = await client.loadSourceUrl(`${wikiOrigin}/clafer/RedirectNonCfr.cfr`, runOpts());
    const nonCfrAll = await client.compileAll(toSource("redir-non-cfr", nonCfrLoaded), runOpts());
    assert.equal(nonCfrAll.status, "failed");
    assert.match(nonCfrAll.imports.stderr, /not a \.cfr file/);

    const htmlLoaded = await client.loadSourceUrl(`${wikiOrigin}/clafer/HtmlMain.cfr`, runOpts());
    const htmlAll = await client.compileAll(toSource("html-import", htmlLoaded), runOpts());
    assert.equal(htmlAll.status, "failed");
    assert.match(htmlAll.imports.stderr, /not as a Clafer model/);

    const hugeLoaded = await client.loadSourceUrl(`${wikiOrigin}/clafer/OversizedMain.cfr`, runOpts());
    const hugeAll = await client.compileAll(toSource("huge-import", hugeLoaded), runOpts());
    assert.equal(hugeAll.status, "failed");
    assert.match(hugeAll.imports.stderr, /larger than 16 MB/);

    // Cancellation aborts an in-flight allowlisted import capture promptly.
    const slowLoaded = await client.loadSourceUrl(`${wikiOrigin}/clafer/SlowMain.cfr`, runOpts());
    const abortController = new AbortController();
    const pendingCancel = client.compileAll(toSource("slow-import", slowLoaded), {
      signal: abortController.signal,
      onOutput: () => {},
    });
    await slowRequested;
    abortController.abort();
    const cancelled = await pendingCancel;
    assert.equal(cancelled.status, "cancelled");
    assert.equal(cancelled.closure, null);

    // Without WORKBENCH_ALLOWED_MODEL_URLS, public-only enforcement remains strict with zero loopback requests.
    const defaultClient = new NativeClient(publicOnly.origin, crypto.randomUUID());
    await assert.rejects(
      defaultClient.loadSourceUrl(`${wikiOrigin}/clafer/ValidMain.cfr`, runOpts()),
      /no public address|public|private|loopback/i,
    );
    const defaultCompile = await defaultClient.compileAll({
      documentId: "default-public",
      revision: 0,
      entry: "ValidMain.cfr",
      files: { "ValidMain.cfr": "//# OPTIONS --import Child.cfr\nDevice : Child\n" },
      importBase: `${wikiOrigin}/clafer/ValidMain.cfr`,
    }, runOpts());
    assert.equal(defaultCompile.status, "failed");
    assert.match(defaultCompile.imports.stderr, /no public address/i);
    assert.equal(childHits, 0);
    assert.equal(secretHits, 0);
  } finally {
    for (const res of openSlowResponses) res.destroy();
    await allowlisted.close();
    await publicOnly.close();
    await new Promise<void>(resolve => wiki.close(() => resolve()));
  }
});
