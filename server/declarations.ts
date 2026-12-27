import { objectiveProjection } from "../src/results/objectives.ts";
import path from "node:path";
import { readFile, stat } from "node:fs/promises";
import type { AssertionDeclaration, Declaration, DeclarationMetadata, ObjectiveDeclaration } from "../src/sessions/contract.ts";
import type { ToolchainInstallation } from "./toolchain.ts";
import type { Backend } from "../src/toolchain/contract.ts";
import type { ProcessOptions } from "./process.ts";
import { runProcess } from "./process.ts";
import { ResultSchema } from "../src/results/schema.ts";

// [impl->req~session-declarations~1]
export async function declarations(installation: ToolchainInstallation, entry: string, options: ProcessOptions, backend: Backend): Promise<DeclarationMetadata> {
  const output = path.join(options.cwd, ".workbench-declarations.json");
  const result = await runProcess(installation.java ?? "java", ["--enable-native-access=ALL-UNNAMED", "-cp",
    [path.resolve(import.meta.dirname, "../dist/native"), installation.compilerJar, installation.solverJar].join(path.delimiter),
    "org.clafer.frontend.WorkbenchDeclarations", entry, options.cwd, output, backend], options);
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
    const traceLength: unknown = JSON.parse(await readFile(output + ".trace-length", "utf8"));
    if (temporal === "true" ? !Number.isSafeInteger(traceLength) || (traceLength as number) < 1 : traceLength !== null) throw new Error("Invalid native trace bound");
    const alloyTemporal: unknown = JSON.parse(await readFile(output + ".alloy-temporal", "utf8"));
    if (alloyTemporal !== null && typeof alloyTemporal !== "boolean") throw new Error("Invalid Alloy temporal metadata");
    const alloyEscapes = await readFile(output + ".alloy-escapes", "utf8");
    if (alloyEscapes !== "true" && alloyEscapes !== "false") throw new Error("Invalid native escape metadata");
    const assertionFile = output + ".assertions";
    if ((await stat(assertionFile)).size > 16 * 1024 * 1024) throw new Error("Assertion metadata exceeds its limit");
    const assertions: unknown = JSON.parse(await readFile(assertionFile, "utf8"));
    if (!Array.isArray(assertions) || assertions.some((a, index) => !a || a.index !== index ||
      ["file", "expression", "nativeLabel"].some(key => typeof a[key] !== "string") ||
      ["line", "column", "endLine", "modelLine"].some(key => !Number.isSafeInteger(a[key]) || a[key] < 1) || a.endLine < a.line)) throw new Error("Invalid native assertion metadata");
    const objectiveFile = output + ".objectives";
    if ((await stat(objectiveFile)).size > 16 * 1024 * 1024) throw new Error("Objective metadata exceeds its limit");
    const objectives: unknown = JSON.parse(await readFile(objectiveFile, "utf8"));
    if (!Array.isArray(objectives) || objectives.some((o, index) => !o || o.index !== index || !["min", "max"].includes(o.direction) ||
      ["file", "source", "expression"].some(key => typeof o[key] !== "string") || !Number.isSafeInteger(o.line) || o.line < 1)) throw new Error("Invalid native objective metadata");
    return { objectives: Object.freeze(objectives.map(o => Object.freeze({ ...o, projection: objectiveProjection(o.projection, schema) }))) as readonly ObjectiveDeclaration[], alloyEscapes: alloyEscapes === "true", assertions: Object.freeze(assertions.map(a => Object.freeze(a))) as readonly AssertionDeclaration[], alloyTemporal: alloyTemporal as boolean | null, temporal: temporal === "true", traceLength: traceLength as number | null, declarations: schema.declarations, qualityAttributes: Object.freeze([...new Set(attributes as string[])]), error: null };
  } catch (error) { return { declarations: [], error: error instanceof Error ? error.message : String(error) }; }
}
