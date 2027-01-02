import path from "node:path";
import { fileURLToPath } from "node:url";
import { TOOLCHAIN } from "../src/toolchain/contract.ts";
import { parseServiceConfig } from "./config.ts";
import { startService } from "./http.ts";
import { ClaferToolchain, installationFromRoot } from "./toolchain.ts";

// [impl->req~deployment-rollout~1]
const root = process.env.CLAFER_TOOLCHAIN_ROOT;
if (!root) throw new Error(`Set CLAFER_TOOLCHAIN_ROOT to the prepared, pinned ${TOOLCHAIN.version} toolchain`);
const config = parseServiceConfig(process.env);
const client = new ClaferToolchain(installationFromRoot(root), { allowedModelUrls: config.allowedModelUrls });
const verified = await client.verifyInstallation();
const service = await startService({
  client,
  assets: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../dist"),
  host: config.host,
  port: config.port,
  basePath: config.basePath,
  allowedOrigins: config.allowedOrigins,
  allowedModelUrls: config.allowedModelUrls,
  maxConcurrentJobs: config.maxConcurrentJobs,
  sessions: config.sessions,
});
console.log(`Clafer Workbench: ${service.baseUrl}`);
console.log(`Toolchain: ${verified.compiler} | ${verified.solver}`);
if (config.allowedOrigins.length) console.log(`Allowed external origins: ${config.allowedOrigins.join(", ")}`);
if (config.allowedModelUrls.length) console.log(`Allowed model URL prefixes: ${config.allowedModelUrls.join(", ")}`);
for (const signal of ["SIGTERM", "SIGINT"] as const) process.once(signal, () => { void service.close(); });
