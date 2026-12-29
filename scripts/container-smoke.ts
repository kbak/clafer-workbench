import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { setTimeout } from "node:timers/promises";
import { TOOLCHAIN } from "../src/toolchain/contract.ts";

const root = path.resolve(import.meta.dirname, "..");
const suppliedImage = process.argv[2];
if (process.argv.length > 3 || suppliedImage?.startsWith("-")) throw new Error("Usage: node scripts/container-smoke.ts [existing-image]");
const image = suppliedImage ?? `clafer-workbench-smoke:${randomUUID()}`;
const probe = readFileSync(path.join(root, "tests/container/smoke.js"), "utf8");
let built = false;
function docker(args: string[]): string {
  return execFileSync("docker", args, { cwd: root, encoding: "utf8", timeout: 30_000 });
}

// [utest->req~deployment-rollout~1]
// Exercise the packaged default entrypoint/user, with no host source/toolchain
// mounts and no published ports. A missing Docker daemon is a failure, not a skip.
try {
  if (!suppliedImage) {
    execFileSync("docker", ["build", "--tag", image, "."], { cwd: root, stdio: "inherit", timeout: 20 * 60_000 });
    built = true;
  }
  for (const readOnly of [false, true]) {
    const name = `clafer-workbench-smoke-${randomUUID()}`;
    let created = false;
    try {
      docker(["create", "--name", name, "--network", "none", "--health-interval=1s", "--health-timeout=3s",
        "--health-start-period=0s", "--health-retries=10",
        // Native solver libraries are extracted here and need executable mappings.
        ...(readOnly ? ["--read-only", "--tmpfs", "/tmp:rw,exec,nosuid,size=256m", "--cap-drop=ALL",
          "--memory=2g", "--cpus=2", "--pids-limit=256", "--env", "WORKBENCH_BASE_PATH=/clafer"] : []), image]);
      created = true;
      docker(["start", name]);
      const deadline = Date.now() + 60_000;
      while (true) {
        const state = JSON.parse(docker(["inspect", "--format", "{{json .State}}", name]));
        assert.equal(state.Running, true, `Container stopped before becoming healthy: ${JSON.stringify(state)}`);
        if (state.Health?.Status === "healthy") break;
        assert.notEqual(state.Health?.Status, "unhealthy", `Container healthcheck failed: ${JSON.stringify(state.Health)}`);
        assert.ok(Date.now() < deadline, "Container did not become healthy within one minute");
        await setTimeout(500);
      }
      process.stdout.write(execFileSync("docker", ["exec", "--interactive", name, "node", "--input-type=module", "-",
        TOOLCHAIN.revision, TOOLCHAIN.languageRevision, TOOLCHAIN.version], {
        input: probe, encoding: "utf8", timeout: 120_000, maxBuffer: 4 * 1024 * 1024,
      }));
      console.log(`Container smoke passed (${readOnly ? "read-only root, prefixed routes" : "default deployment"}).`);
    } catch (error) {
      if (created) {
        try { process.stderr.write(docker(["logs", name])); } catch { /* Preserve the original failure. */ }
      }
      throw error;
    } finally {
      if (created) docker(["rm", "--force", name]);
    }
  }
} finally {
  if (built) docker(["image", "rm", "--force", image]);
}
