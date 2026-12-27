import { mkdir } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { installationFromRoot } from "../server/toolchain.ts";
const root = process.env.CLAFER_TOOLCHAIN_ROOT;
if (!root) throw new Error("Set CLAFER_TOOLCHAIN_ROOT before building the native import adapter");
await mkdir("dist/native", { recursive: true });
const result = spawnSync(process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, "bin/java") : "java", ["-m", "jdk.compiler/com.sun.tools.javac.Main", "--release", "21", "-cp", installationFromRoot(root).compilerJar,
  "-d", "dist/native", "server/native/org/clafer/frontend/WorkbenchImports.java"], { stdio: "inherit" });
if (result.status !== 0) throw new Error("Building the import adapter requires the full Java 21 JDK");
