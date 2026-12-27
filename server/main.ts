import path from "node:path";
import { fileURLToPath } from "node:url";
import { startService } from "./http.ts";
import { ClaferToolchain, installationFromRoot } from "./toolchain.ts";

const root = process.env.CLAFER_TOOLCHAIN_ROOT;
if (!root) throw new Error("Set CLAFER_TOOLCHAIN_ROOT to the prepared, pinned 0.6.2 toolchain");
const client = new ClaferToolchain(installationFromRoot(root));
await client.verifyInstallation();
const service = await startService({ client, assets: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../dist"),
  port: Number(process.env.WORKBENCH_PORT ?? 4173) });
console.log(`Clafer Workbench: ${service.origin}`);
for (const signal of ["SIGTERM", "SIGINT"] as const) process.once(signal, () => { void service.close(); });
