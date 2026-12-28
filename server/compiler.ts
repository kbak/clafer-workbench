import { readFile, stat, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import type { CompilerArtifact, CompilerDiagnostic, CompilerFormat, ProcessResult, SourceDocument } from "../src/toolchain/contract.ts";
import { runProcess } from "./process.ts";

const representations: Record<CompilerFormat, readonly [string, string, string]> = {
  json: ["json", "JSON IR", "application/json"], clafer: ["des.cfr", "Rich Explicit Clafer", "text/plain"],
  core: ["core.cfr", "Core Explicit Clafer", "text/plain"], alloy: ["als", "Alloy", "text/plain"],
  html: ["html", "HTML", "text/html"], graph: ["dot", "Model graph", "text/vnd.graphviz"],
  cvlgraph: ["cvl.dot", "CVL graph", "text/vnd.graphviz"],
};
const sidecars = [
  ["cfr-map", "Compiler UID map", "application/json"],
  ["des.cfr-scope", "Rich model scopes", "text/plain"], ["core.cfr-scope", "Core model scopes", "text/plain"],
  ["cfr-scope", "Alloy scopes", "text/plain"], ["map", "Alloy mapping", "text/plain"],
  ["map.json", "Alloy source mapping", "application/json"],
] as const;

/** Link only compiler locations that name a captured local file or an explicit HTTP(S) URL. */
// [impl->req~compiler-diagnostics~1]
export function compilerDiagnostics(source: SourceDocument, process: ProcessResult, root: string): CompilerDiagnostic[] {
  const htmlEnd = process.stdout.lastIndexOf("</html>");
  const stdout = htmlEnd >= 0 ? process.stdout.slice(htmlEnd + 7) : process.stdout;
  const raw = `${stdout}\n${process.stderr}`, diagnostics: CompilerDiagnostic[] = [];
  const location = (file: string) => {
    const relative = path.relative(root, path.resolve(root, file));
    if (Object.hasOwn(source.files, relative)) return relative;
    try { const url = new URL(file); if (["http:", "https:"].includes(url.protocol) && !url.username && !url.password) return url.href; } catch { /* not a URL */ }
    return undefined;
  };
  if (process.end === "exited" && process.code !== 0) for (const match of raw.matchAll(/^(Parse failed|Compile error) at (.+):(\d+):(\d+)\.\.\.\r?\n([^\r\n]+)/gm)) {
    const file = location(match[2]!);
    diagnostics.push({ severity: "error", message: match[5]!, ...(file ? { file, line: Number(match[3]), column: Number(match[4]) } : {}) });
  }
  if (process.end === "exited" && process.code !== 0) for (const match of raw.matchAll(/^([^<>\r\n]+):(\d+):(\d+): ([^\r\n]+)/gm)) {
    const file = location(match[1]!);
    if (file) diagnostics.push({ severity: "error", message: match[4]!, file, line: Number(match[2]), column: Number(match[3]) });
  }
  for (const match of raw.matchAll(/^Warning: (.+):(\d+):(\d+): ([^\r\n]+)/gm)) {
    const file = location(match[1]!);
    diagnostics.push({ severity: "warning", message: match[4]!, ...(file ? { file, line: Number(match[2]), column: Number(match[3]) } : {}) });
  }
  if ((process.end !== "exited" || process.code !== 0) && !diagnostics.some(d => d.severity === "error")) {
    // Keep unfamiliar native formats in Output. In particular, do not guess file offsets from HTML errors.
    diagnostics.push({ severity: "error", message: process.end === "exited"
      ? "Compilation failed. See the native diagnostic in Output."
      : `Compilation ${process.end}. ${process.error ?? "See Output for retained messages."}` });
  }
  return diagnostics;
}

export async function clearCompilerMetadata(source: SourceDocument, root: string): Promise<void> {
  const base = path.join(root, source.entry.replace(/\.cfr$/iu, ""));
  await Promise.all(sidecars.map(([extension]) => rm(`${base}.${extension}`, { force: true })));
}

// [impl->req~compiler-artifacts~1]
export async function collectCompilation(source: SourceDocument, format: CompilerFormat, process: ProcessResult,
  root: string, signal?: AbortSignal) {
  const diagnostics = compilerDiagnostics(source, process, root);
  if (process.end !== "exited" || process.code !== 0) {
    const end = process.stdout.lastIndexOf("</html>");
    const diagnosticArtifact = format === "html" && process.end === "exited" && process.stdout.startsWith("<!DOCTYPE html>") && end >= 0
      ? { name: `${path.basename(source.entry).replace(/\.cfr$/iu, "")}.errors.html`, label: "HTML diagnostics", mediaType: "text/html", text: process.stdout.slice(0, end + 7) } : undefined;
    return { artifact: null, artifacts: [], diagnostics, ...(diagnosticArtifact ? { diagnosticArtifact } : {}) };
  }
  const base = path.join(root, source.entry.replace(/\.cfr$/iu, ""));
  const name = path.basename(source.entry).replace(/\.cfr$/iu, ""), artifacts: CompilerArtifact[] = [];
  for (const [extension, label, mediaType] of sidecars) {
    const file = `${base}.${extension}`;
    try {
      if ((await stat(file)).size > 64 * 1024 * 1024) throw new Error("Compiler metadata exceeds the 64 MiB limit");
      artifacts.push({ name: `${name}.${extension}`, label, mediaType, text: await readFile(file, "utf8") });
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  }
  // Source OPTIONS may request core lowering even when Rich was selected. Report the native result honestly.
  const effectiveFormat = format === "clafer" && artifacts.some(a => a.name.endsWith(".core.cfr-scope")) ? "core" : format;
  const [extension, label, mediaType] = representations[effectiveFormat];
  const artifact = process.stdout;
  artifacts.unshift({ name: `${name}.${extension}`, label, mediaType, text: artifact });
  if (format !== "graph" && format !== "cvlgraph") return { artifact, artifacts, diagnostics };
  const dot = path.join(root, "workbench-preview.dot");
  await writeFile(dot, artifact);
  const rendered = await runProcess("dot", ["-Tsvg", "-Gfontsize=9", "-Nfontsize=9", "-Efontsize=9", dot], { cwd: root, timeoutMs: 15_000,
    ...(signal ? { signal } : {}) });
  if (rendered.end === "exited" && rendered.code === 0 && rendered.stdout.includes("<svg")) {
    return { artifact, artifacts, diagnostics, preview: rendered.stdout };
  }
  return { artifact, artifacts, diagnostics, previewError: `Graph preview unavailable (${rendered.end}). ${rendered.stderr || rendered.error || "Install Graphviz to render diagrams."} The DOT artifact is retained.` };
}
