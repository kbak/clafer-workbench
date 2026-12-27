import { spawnSync } from "node:child_process";
import { mkdirSync, existsSync, realpathSync } from "node:fs";
import path from "node:path";
import { TOOLCHAIN } from "../src/toolchain/contract.ts";

const destination = process.env.CLAFER_TOOLCHAIN_ROOT;
if (!destination || !path.isAbsolute(destination)) throw new Error("Set CLAFER_TOOLCHAIN_ROOT to an absolute directory outside the repository");
const root = path.resolve(import.meta.dirname, "..");
const relative = path.relative(root, destination);
if (relative === "" || (!relative.startsWith(".." + path.sep) && !path.isAbsolute(relative))) {
  throw new Error("The toolchain checkout must stay outside the product repository");
}
mkdirSync(destination, { recursive: true });
const actualRelative = path.relative(realpathSync(root), realpathSync(destination));
if (actualRelative === "" || (!actualRelative.startsWith(".." + path.sep) && !path.isAbsolute(actualRelative))) {
  throw new Error("The toolchain path resolves inside the product repository");
}
function run(command: string, args: string[], capture = false): string {
  const result = spawnSync(command, args, { cwd: destination, encoding: "utf8", stdio: capture ? "pipe" : "inherit" });
  if (result.error || result.status !== 0) throw new Error(`${command} failed: ${result.error?.message ?? result.stderr ?? result.status}`);
  return result.stdout?.trim() ?? "";
}
if (!existsSync(path.join(destination, ".git"))) {
  run("git", ["init"]);
  run("git", ["remote", "add", "origin", TOOLCHAIN.repository]);
  run("git", ["fetch", "--depth", "1", "origin", TOOLCHAIN.revision]);
  run("git", ["checkout", "--detach", "FETCH_HEAD"]);
}
if (run("git", ["rev-parse", "HEAD"], true) !== TOOLCHAIN.revision || run("git", ["status", "--porcelain"], true) !== "") {
  throw new Error("Existing toolchain checkout differs from the pin; choose a fresh external directory");
}
run(process.env.MAVEN_EXECUTABLE ?? "mvn", ["-B", "-ntp", "-pl", "solver", "-am", "-DskipTests", "package"]);
