import { readFile, mkdir, writeFile } from "node:fs/promises";
import { gunzipSync } from "node:zlib";
import path from "node:path";
import type { Tool } from "../src/toolchain/contract.ts";
import { CATALOGUES, findExample } from "../src/compat/catalogues.ts";
import type { CatalogueEntry } from "../src/compat/catalogues.ts";

const examplesRoot = path.resolve(import.meta.dirname, "../examples");

export interface ExampleFile {
  readonly entry: CatalogueEntry;
  readonly text: string;
  readonly mediaType: string;
}

// [impl->req~catalogues-routes~1]
export async function readExampleFile(tool: Tool | null, file: string): Promise<ExampleFile | null> {
  const entry = findExample(tool, file);
  if (!entry) return null;
  const filename = entry.gzipped ? `${entry.file}.gz` : entry.file;
  const fullPath = path.join(examplesRoot, entry.tool, filename);
  const raw = await readFile(fullPath);
  const text = (entry.gzipped ? gunzipSync(raw) : raw).toString("utf8");
  return Object.freeze({
    entry,
    text,
    mediaType: "text/plain; charset=utf-8",
  });
}

async function writeIfAbsent(target: string, text: string): Promise<void> {
  await mkdir(path.dirname(target), { recursive: true });
  try {
    await writeFile(target, text, { flag: "wx" });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
}

/** Stage bundled .cfr examples under <root>/Examples/ without overwriting user-supplied files. */
// [impl->req~catalogues-routes~1]
export async function stageExamples(workspaceRoot: string, tool?: Tool): Promise<void> {
  const toolsOrder: Tool[] = tool
    ? [tool, ...(["ide", "configure", "optimize"] as const).filter(t => t !== tool)]
    : ["ide", "configure", "optimize"];
  const rootExamples = path.join(workspaceRoot, "Examples");
  for (const t of toolsOrder) {
    for (const entry of CATALOGUES[t]) {
      if (entry.kind !== "model") continue;
      const loaded = await readExampleFile(t, entry.file);
      if (!loaded) continue;
      // Tool-qualified path: Examples/<tool>/<file>
      await writeIfAbsent(path.join(rootExamples, t, entry.file), loaded.text);
      // Direct legacy path: Examples/<file> (active tool takes priority when filenames overlap)
      await writeIfAbsent(path.join(rootExamples, entry.file), loaded.text);
    }
  }
}
