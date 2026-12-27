import { zipSync, strToU8 } from "fflate";
import type { SourceContent } from "../workspace/workspace.ts";

export const MANIFEST = "clafer-workbench.json";
// [impl->req~source-imports~1]
export function encodeBundle(source: SourceContent): Uint8Array {
  const files = Object.fromEntries(Object.entries(source.files).map(([name, text]) => [name, strToU8(text)]));
  files[MANIFEST] = strToU8(JSON.stringify({ version: 1, entry: source.entry, ...(source.importBase ? { importBase: source.importBase } : {}) }, null, 2) + "\n");
  return zipSync(files, { level: 0 });
}
export async function readFolder(files: readonly File[]): Promise<SourceContent> {
  const sources: Record<string, string> = {}, root = files[0]?.webkitRelativePath.split("/")[0] ?? "Model";
  let bytes = 0, settings: { version?: number; entry?: string; importBase?: string } = {};
  for (const file of files) {
    const name = file.webkitRelativePath.split("/").slice(1).join("/") || file.name;
    if (!name.endsWith(".cfr") && name !== MANIFEST) continue;
    bytes += file.size;
    if (bytes > 2 * 1024 * 1024) throw new Error("Choose a source bundle no larger than 2 MiB");
    if (name === MANIFEST) {
      settings = JSON.parse(await file.text());
      if (!settings || typeof settings !== "object" || Array.isArray(settings) || settings.version !== 1 || typeof settings.entry !== "string" || (settings.importBase !== undefined && typeof settings.importBase !== "string")) throw new Error("Invalid source bundle settings");
    } else {
      if (Object.hasOwn(sources, name)) throw new Error("Duplicate source file path");
      sources[name] = await file.text();
    }
  }
  const names = Object.keys(sources).sort((a, b) => a.length - b.length || a.localeCompare(b));
  if (!names.length) throw new Error("The folder contains no .cfr source files");
  const entry = settings.entry ?? (Object.hasOwn(sources, "model.cfr") ? "model.cfr" : names[0]!);
  if (!Object.hasOwn(sources, entry)) throw new Error("The bundle's entry file is missing");
  return { title: root, entry, files: sources, ...(settings.importBase ? { importBase: settings.importBase } : {}) };
}
