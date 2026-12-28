import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { DEFAULT_SERVICE_CONFIG, parseServiceConfig } from "../server/config.ts";

// [utest->req~deployment-rollout~1]
test("parseServiceConfig returns safe loopback defaults when environment is unset", () => {
  const config = parseServiceConfig({});
  assert.deepEqual(config, DEFAULT_SERVICE_CONFIG);
  assert.equal(config.host, "127.0.0.1");
  assert.equal(config.port, 4173);
  assert.equal(config.basePath, "");
  assert.deepEqual(config.allowedOrigins, []);
  assert.equal(config.maxConcurrentJobs, 4);
  assert.deepEqual(config.sessions, {
    maxActive: 8,
    maxRetained: 16,
    leaseMs: 900_000,
    historyBytes: 64 * 1024 * 1024,
  });
});

// [utest->req~deployment-rollout~1]
test("parseServiceConfig normalizes valid deployment overrides and auto-raises maxRetained to maxActive", () => {
  const config = parseServiceConfig({
    WORKBENCH_HOST: " 0.0.0.0 ",
    WORKBENCH_PORT: "8080",
    WORKBENCH_BASE_PATH: "clafer/workbench/",
    WORKBENCH_ALLOWED_ORIGINS: "https://clafer.example.org/, http://proxy.local:8443, https://clafer.example.org",
    WORKBENCH_MAX_CONCURRENT_JOBS: "12",
    WORKBENCH_MAX_ACTIVE_SESSIONS: "20",
    WORKBENCH_SESSION_LEASE_MS: "60000",
    WORKBENCH_HISTORY_BYTES: "1048576",
  });
  assert.equal(config.host, "0.0.0.0");
  assert.equal(config.port, 8080);
  assert.equal(config.basePath, "/clafer/workbench");
  assert.deepEqual(config.allowedOrigins, ["https://clafer.example.org", "http://proxy.local:8443"]);
  assert.equal(config.maxConcurrentJobs, 12);
  assert.equal(config.sessions.maxActive, 20);
  assert.equal(config.sessions.maxRetained, 20);
  assert.equal(config.sessions.leaseMs, 60_000);
  assert.equal(config.sessions.historyBytes, 1_048_576);

  const explicitRetained = parseServiceConfig({
    WORKBENCH_HOST: "::1",
    WORKBENCH_PORT: "0",
    WORKBENCH_MAX_ACTIVE_SESSIONS: "6",
    WORKBENCH_MAX_RETAINED_SESSIONS: "32",
  });
  assert.equal(explicitRetained.host, "::1");
  assert.equal(explicitRetained.port, 0);
  assert.equal(explicitRetained.sessions.maxActive, 6);
  assert.equal(explicitRetained.sessions.maxRetained, 32);
});

// [utest->req~deployment-rollout~1]
test("parseServiceConfig rejects invalid host, port, base path, origins and resource limits", () => {
  for (const invalid of [
    { WORKBENCH_HOST: "   " },
    { WORKBENCH_HOST: "127.0.0.1/24" },
    { WORKBENCH_HOST: "bad host" },
    { WORKBENCH_PORT: "-1" },
    { WORKBENCH_PORT: "65536" },
    { WORKBENCH_PORT: "80.5" },
    { WORKBENCH_PORT: "http" },
    { WORKBENCH_BASE_PATH: "/clafer/../secret" },
    { WORKBENCH_BASE_PATH: "/clafer?x=1" },
    { WORKBENCH_BASE_PATH: "/clafer#frag" },
    { WORKBENCH_BASE_PATH: "/clafer space" },
    { WORKBENCH_BASE_PATH: "/clafer\\sub" },
    { WORKBENCH_ALLOWED_ORIGINS: "not-a-url" },
    { WORKBENCH_ALLOWED_ORIGINS: "ftp://clafer.example.org" },
    { WORKBENCH_ALLOWED_ORIGINS: "https://user:pass@clafer.example.org" },
    { WORKBENCH_ALLOWED_ORIGINS: "https://clafer.example.org/clafer" },
    { WORKBENCH_ALLOWED_ORIGINS: "https://clafer.example.org?a=1" },
    { WORKBENCH_ALLOWED_ORIGINS: "https://clafer.example.org#top" },
    { WORKBENCH_ALLOWED_MODEL_URLS: "not-a-url" },
    { WORKBENCH_ALLOWED_MODEL_URLS: "ftp://wiki.local/clafer" },
    { WORKBENCH_ALLOWED_MODEL_URLS: "http://user:pass@wiki.local/clafer" },
    { WORKBENCH_ALLOWED_MODEL_URLS: "http://wiki.local/clafer?x=1" },
    { WORKBENCH_ALLOWED_MODEL_URLS: "http://wiki.local/clafer#top" },
    { WORKBENCH_ALLOWED_MODEL_URLS: "http://wiki.local/clafer/../secret" },
    { WORKBENCH_ALLOWED_MODEL_URLS: "http://wiki.local/clafer/%2e%2e/secret" },
    { WORKBENCH_ALLOWED_MODEL_URLS: "http://wiki.local/clafer%2fsub" },
    { WORKBENCH_MAX_CONCURRENT_JOBS: "0" },
    { WORKBENCH_MAX_CONCURRENT_JOBS: "65" },
    { WORKBENCH_MAX_ACTIVE_SESSIONS: "0" },
    { WORKBENCH_MAX_ACTIVE_SESSIONS: "129" },
    { WORKBENCH_MAX_ACTIVE_SESSIONS: "10", WORKBENCH_MAX_RETAINED_SESSIONS: "8" },
    { WORKBENCH_SESSION_LEASE_MS: "999" },
    { WORKBENCH_HISTORY_BYTES: "1024" },
  ]) {
    assert.throws(() => parseServiceConfig(invalid), Error, `Expected rejection for ${JSON.stringify(invalid)}`);
  }

  const withModels = parseServiceConfig({
    WORKBENCH_ALLOWED_MODEL_URLS: "http://127.0.0.1:8091/clafer/, https://wiki.internal/models, http://127.0.0.1:8091/clafer",
  });
  assert.deepEqual(withModels.allowedModelUrls, ["http://127.0.0.1:8091/clafer", "https://wiki.internal/models"]);
});

// [utest->req~deployment-rollout~1]
test("deployment packaging, rollout documentation and contributor maps are published", async () => {
  const [dockerfile, dockerignore, deployment, readme, contributing] = await Promise.all([
    readFile(path.resolve("Dockerfile"), "utf8"),
    readFile(path.resolve(".dockerignore"), "utf8"),
    readFile(path.resolve("docs/deployment.md"), "utf8"),
    readFile(path.resolve("README.md"), "utf8"),
    readFile(path.resolve("CONTRIBUTING.md"), "utf8"),
  ]);

  assert.match(dockerfile, /scripts\/prepare-toolchain\.ts/);
  assert.match(dockerfile, /USER workbench/);
  assert.match(dockerfile, /\/api\/health/);
  assert.match(dockerfile, /CMD \["node", "server\/main\.ts"\]/);
  assert.match(dockerignore, /^node_modules$/m);
  assert.match(dockerignore, /^dist$/m);

  for (const token of [
    "WORKBENCH_HOST",
    "WORKBENCH_PORT",
    "WORKBENCH_BASE_PATH",
    "WORKBENCH_ALLOWED_ORIGINS",
    "WORKBENCH_ALLOWED_MODEL_URLS",
    "/api/health",
    "/api/version",
    "/ClaferIDE/",
    "/ClaferConfigurator/",
    "/ClaferMooVisualizer/",
    "claferFileURL",
    "Rollback procedure",
  ]) {
    assert.ok(deployment.includes(token), `docs/deployment.md should document ${token}`);
  }

  assert.match(readme, /## Implementation map/i);
  assert.match(readme, /docs\/deployment\.md/);
  assert.match(contributing, /## Contributor map/i);
  assert.match(contributing, /docs\/deployment\.md/);
});
