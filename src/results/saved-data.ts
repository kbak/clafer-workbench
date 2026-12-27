import type { SolutionRecord } from "../toolchain/contract.ts";
import { losslessJson, object } from "./json.ts";
export const DATA_BYTES = 64 * 1024 * 1024;

// [impl->req~model-data~1]
export function savedData(text: string): readonly SolutionRecord[] {
  if (new TextEncoder().encode(text).length > DATA_BYTES) throw new Error("Saved data exceeds the 64 MiB import limit");
  const records: SolutionRecord[] = []; let at = 0;
  while (at < text.length) {
    while (/[ \t\r\n]/u.test(text[at] ?? "") && at < text.length) at++;
    if (at === text.length) break;
    if (text[at] !== "{") throw new Error("Expected original native JSON instances; unexpected or legacy text remains in the file");
    const start = at, stack: string[] = []; let quoted = false, escaped = false;
    do {
      const c = text[at++];
      if (quoted) { if (escaped) escaped = false; else if (c === "\\") escaped = true; else if (c === '"') quoted = false; }
      else if (c === '"') quoted = true;
      else if (c === "{" || c === "[") { stack.push(c === "{" ? "}" : "]"); if (stack.length > 512) throw new Error("Saved data exceeds the JSON nesting limit"); }
      else if (c === "}" || c === "]") { if (stack.pop() !== c) throw new Error("Malformed saved instance"); }
    } while (at < text.length && (quoted || stack.length));
    if (quoted || stack.length) throw new Error("Incomplete saved instance at the end of the file");
    const json = text.slice(start, at), value = object(losslessJson(json));
    if (!Array.isArray(value.elements) || Object.hasOwn(value, "states")) throw new Error("Optimization imports require static native instances");
    records.push(Object.freeze({ kind: "instance", json }));
  }
  if (!records.length) throw new Error("No instances in the selected file");
  return Object.freeze(records);
}
