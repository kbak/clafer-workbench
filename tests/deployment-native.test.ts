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
test("prefixed service reports live health, verified 0.6.2 toolchain versions and reverse-proxy compatibility routes", async () => {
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

    // Version GET and HEAD report verified pinned 0.6.2 compiler and solver strings.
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
    assert.match(version.toolchain.compiler, /v0\.6\.2/);
    assert.match(version.toolchain.solver, /v0\.6\.2/);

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
