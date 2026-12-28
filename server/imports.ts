import { createHash } from "node:crypto";
import { readFile, writeFile, stat, mkdtemp } from "node:fs/promises";
import path from "node:path";
import type { ProcessResult, SourceClosure, CapturedSource, SourceDocument } from "../src/toolchain/contract.ts";
import type { ToolchainInstallation } from "./toolchain.ts";
import type { ProcessOptions } from "./process.ts";
import { runProcess } from "./process.ts";
import { normalizeAllowedModelUrls } from "./url-policy.ts";

const classes = path.resolve(import.meta.dirname, "../dist/native");
export function importArguments(installation: ToolchainInstallation, args: string[]): string[] {
  return ["-cp", `${classes}${path.delimiter}${installation.compilerJar}`, "org.clafer.frontend.WorkbenchImports", ...args];
}
function closureDigest(entry: string, files: readonly CapturedSource[]): string {
  return createHash("sha256").update(JSON.stringify({ entry, files })).digest("hex");
}

// [impl->req~source-imports~1]
// [impl->req~deployment-rollout~1]
export async function captureImports(installation: ToolchainInstallation, source: SourceDocument, inputDigest: string,
  root: string, options: Omit<ProcessOptions, "cwd"> & { readonly imports?: SourceClosure; readonly allowedModelUrls?: readonly string[] }): Promise<{ process: ProcessResult; closure: SourceClosure | null; directory: string }> {
  const allowedModelUrls = normalizeAllowedModelUrls(options.allowedModelUrls);
  const privateRoot = await mkdtemp(path.join(root, ".capture-"));
  const directory = path.join(privateRoot, "sources"), manifest = path.join(privateRoot, "manifest.json");
  let cache = "-";
  if (options.imports) {
    const imported = options.imports;
    if (imported.inputDigest !== inputDigest || closureDigest(imported.entry, imported.files) !== imported.digest) {
      throw new Error("Captured imports belong to different source contents; compile or refresh imports again");
    }
    const urls = imported.files.filter(file => /^https?:\/\//i.test(file.id));
    const count = Buffer.alloc(4); count.writeInt32BE(urls.length);
    const parts: Buffer[] = [count];
    for (const file of urls) for (const value of [file.id, file.text]) {
      const data = Buffer.from(value, "utf8"), size = Buffer.alloc(4); size.writeInt32BE(data.length); parts.push(size, data);
    }
    cache = path.join(privateRoot, "imports.cache"); await writeFile(cache, Buffer.concat(parts));
  }
  let policy = "-";
  if (allowedModelUrls.length > 0) {
    policy = path.join(privateRoot, "allowed-urls.txt");
    await writeFile(policy, `${allowedModelUrls.join("\n")}\n`, "utf8");
  }
  const process = await runProcess(installation.java ?? "java", importArguments(installation,
    ["capture", source.entry, root, directory, manifest, cache, source.importBase ?? "-", policy]), { ...options, cwd: root });
  if (process.end !== "exited" || process.code !== 0) return { process, closure: null, directory };
  if ((await stat(manifest)).size > 384 * 1024 * 1024) throw new Error("The captured source manifest exceeds its limit");
  const captured = JSON.parse(await readFile(manifest, "utf8")) as { entry: string; files: CapturedSource[] };
  if (!Array.isArray(captured.files) || !captured.files.some(file => file.path === captured.entry)) throw new Error("The native importer returned no entry file");
  const closure = { ...captured, inputDigest, digest: closureDigest(captured.entry, captured.files) };
  if (options.imports && closure.digest !== options.imports.digest) throw new Error("Captured imports no longer match the model's import graph; compile again");
  return { process, closure, directory };
}

export function stagedSource(source: SourceDocument, closure: SourceClosure): SourceDocument {
  return { documentId: source.documentId, revision: source.revision, entry: closure.entry,
    files: Object.fromEntries(closure.files.map(file => [file.path, file.text])) };
}
export function originalDiagnostics<T extends { readonly file?: string }>(diagnostics: readonly T[], closure: SourceClosure): T[] {
  return diagnostics.map(d => ({ ...d, ...(d.file ? { file: closure.files.find(file => file.path === d.file)?.id ?? d.file } : {}) }));
}
