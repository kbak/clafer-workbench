import path from "node:path";
import { readFile, stat } from "node:fs/promises";
import type { Declaration, DeclarationMetadata } from "../src/sessions/contract.ts";
import type { ToolchainInstallation } from "./toolchain.ts";
import type { ProcessOptions } from "./process.ts";
import { runProcess } from "./process.ts";

// [impl->req~session-declarations~1]
export async function declarations(installation: ToolchainInstallation, entry: string, options: ProcessOptions): Promise<DeclarationMetadata> {
  const output = path.join(options.cwd, ".workbench-declarations.json");
  const result = await runProcess(installation.java ?? "java", ["-cp",
    [path.resolve(import.meta.dirname, "../dist/native"), installation.compilerJar].join(path.delimiter),
    "org.clafer.frontend.WorkbenchDeclarations", entry, options.cwd, output], options);
  if (result.end !== "exited" || result.code !== 0) return { declarations: [], error: result.error ?? (result.stderr || `Declaration metadata ${result.end}`) };
  try {
    if ((await stat(output)).size > 16 * 1024 * 1024) throw new Error("Declaration metadata exceeds its limit");
    const data: unknown = JSON.parse(await readFile(output, "utf8"));
    if (!Array.isArray(data)) throw new Error("Invalid declaration metadata");
    const uids = new Set<string>();
    for (const item of data) {
      if (!item || typeof item !== "object" || typeof item.uid !== "string" || !item.uid || /[\s\0]/u.test(item.uid) ||
        uids.has(item.uid) || typeof item.abstract !== "boolean" || !Array.isArray(item.path) || !item.path.length ||
        item.path.some((part: unknown) => typeof part !== "string" || !part)) throw new Error("Invalid declaration identity");
      uids.add(item.uid);
    }
    return { declarations: data as Declaration[], error: null };
  } catch (error) { return { declarations: [], error: error instanceof Error ? error.message : String(error) }; }
}
