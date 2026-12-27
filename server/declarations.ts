import path from "node:path";
import { readFile, stat } from "node:fs/promises";
import type { Declaration, DeclarationMetadata } from "../src/sessions/contract.ts";
import type { ToolchainInstallation } from "./toolchain.ts";
import type { ProcessOptions } from "./process.ts";
import { runProcess } from "./process.ts";
import { ResultSchema } from "../src/results/schema.ts";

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
    const schema = new ResultSchema(data as Declaration[]);
    const modelFile = output + ".model";
    if ((await stat(modelFile)).size > 16 * 1024 * 1024) throw new Error("Model metadata exceeds its limit");
    const model = JSON.parse(await readFile(modelFile, "utf8"));
    const attributes: unknown = model.objectives?._attributes ?? [];
    if (!Array.isArray(attributes) || attributes.some(uid => typeof uid !== "string")) throw new Error("Invalid quality metadata");
    for (const uid of attributes) schema.declaration(uid as string);
    const temporal = await readFile(output + ".temporal", "utf8");
    if (temporal !== "true" && temporal !== "false") throw new Error("Invalid temporal metadata");
    return { temporal: temporal === "true", declarations: schema.declarations, qualityAttributes: Object.freeze([...new Set(attributes as string[])]), error: null };
  } catch (error) { return { declarations: [], error: error instanceof Error ? error.message : String(error) }; }
}
