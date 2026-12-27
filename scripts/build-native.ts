import { mkdir } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { installationFromRoot } from "../server/toolchain.ts";
const root = process.env.CLAFER_TOOLCHAIN_ROOT;
if (!root) throw new Error("Set CLAFER_TOOLCHAIN_ROOT before building the native adapters");
await mkdir("dist/native", { recursive: true });
const result = spawnSync(process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, "bin/java") : "java", ["-m", "jdk.compiler/com.sun.tools.javac.Main", "--release", "21", "-cp", [installationFromRoot(root).compilerJar, installationFromRoot(root).solverJar].join(path.delimiter),
  "-d", "dist/native", "server/native/org/clafer/frontend/WorkbenchImports.java", "server/native/org/clafer/frontend/WorkbenchDeclarations.java", "server/native/org/clafer/workbench/WorkbenchRepl.java", "server/native/org/clafer/cli/WorkbenchZ3.java", "server/native/org/clafer/workbench/WorkbenchSolutionViews.java"], { stdio: "inherit" });
if (result.status !== 0) throw new Error("Building the native adapters requires the full Java 21 JDK");
