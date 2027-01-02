import { mkdtemp, writeFile, readFile, stat, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ToolchainInstallation, RunOptions } from "./toolchain.ts";
import type { SolutionViewRequest, SolutionViews, SolutionViewArtifacts } from "../src/results/views.ts";
import { ResultDataset } from "../src/results/store.ts";
import type { ResultNode, ResultVariant } from "../src/results/store.ts";
import { TOOLCHAIN } from "../src/toolchain/contract.ts";
import { runProcess } from "./process.ts";

const MAX_BYTES = 16 * 1024 * 1024;
/** Only bounded, already schema-validated values cross the native view bridge. */
function encode(request: SolutionViewRequest, data: ResultDataset): Buffer {
  const chunks: Buffer[] = []; let bytes = 0;
  let decimalCharacters = 0n;
  const add = (chunk: Buffer): void => { bytes += chunk.length; if (bytes > MAX_BYTES) throw new Error("Solution view input exceeds 16 MiB; raw records remain available"); chunks.push(chunk); };
  const int = (n: number): void => { const b = Buffer.alloc(4); b.writeInt32BE(n); add(b); };
  const byte = (n: number): void => add(Buffer.from([n]));
  const text = (s: string): void => { const b = Buffer.from(s, "utf8"); int(b.length); add(b); };
  const variant = (v: ResultVariant): void => {
    byte(v.record.kind === "trace" ? 1 : 0); int(v.loop ?? -1); int(v.states.length);
    for (const state of v.states) {
      const children = new Map<string | null, ResultNode[]>();
      for (const node of state.nodes) { const list = children.get(node.parent) ?? []; list.push(node); children.set(node.parent, list); }
      const nodes = (parent: string | null): void => {
        const list = children.get(parent) ?? []; int(list.length);
        for (const node of list) {
          text(node.id); text(node.declarationUid); const value = node.value;
          switch (value.kind) {
            case "presence": case "unavailable": byte(0); break;
            case "number": {
              if (value.type === "decimal" && (value.exact.exponent > 1_000_000n || value.exact.exponent < -1_000_000n)) throw new Error("Decimal text expansion exceeds the solution view limit; raw records remain available");
              if (value.type === "decimal") {
                // Native BigDecimal renders plain text, including an integer's
                // .0 suffix. Charge all states and both full/Diff inputs before
                // invoking Java, without allocating the expanded decimal.
                const { numerator, exponent } = value.exact;
                const coefficient = numerator.toString(), sign = numerator < 0n ? 1n : 0n;
                const digits = BigInt(coefficient.length) - sign;
                decimalCharacters += numerator === 0n ? 3n : sign + (exponent >= 0n
                  ? digits + exponent + 2n : digits + exponent > 0n ? digits + 1n : 2n - exponent);
                if (decimalCharacters > BigInt(MAX_BYTES)) throw new Error("Decimal text expansion exceeds the cumulative 16 MiB solution view limit; raw records remain available");
              }
              byte({ int: 1, decimal: 2, real: 3, double: 4 }[value.type]); text(value.text); break;
            }
            case "double-special": byte(4); text(value.text); break;
            case "string": byte(5); text(value.text); break;
            case "reference": byte(6); text(value.target); break;
            case "algebraic": byte(7); text(value.text); break;
            case "bitvector": byte(8); int(value.width); text(value.unsigned); break;
          }
          nodes(node.id);
        }
      };
      nodes(null);
    }
  };
  int(1); byte(request.backend === "z3" ? 1 : 0); int(request.ordinal); int(data.schema.declarations.length);
  for (const d of data.schema.declarations) { text(d.uid); text(d.path.at(-1)!); }
  byte(request.previous ? 1 : 0); if (request.previous) variant(data.records[0]!); variant(data.records.at(-1)!);
  return Buffer.concat(chunks);
}
function decode(data: Buffer): { text: string; dot: string; diffText: string; diffDot: string } {
  let at = 0;
  const int = (): number => { if (at + 4 > data.length) throw new Error("Truncated native views"); const n = data.readInt32BE(at); at += 4; return n; };
  const text = (): string => { const n = int(); if (n < 0 || at + n > data.length) throw new Error("Truncated native view text"); const text = data.subarray(at, at + n).toString("utf8"); at += n; return text; };
  if (int() !== 1) throw new Error("Unsupported native view output");
  const result = { text: text(), dot: text(), diffText: text(), diffDot: text() };
  if (at !== data.length) throw new Error("Trailing native view output"); return result;
}

// [impl->req~solution-render~1]
export async function renderSolution(installation: ToolchainInstallation, input: SolutionViewRequest, options: RunOptions = {}): Promise<SolutionViews> {
  const request = structuredClone(input);
  if (!request || !["choco", "alloy", "z3"].includes(request.backend) || !Number.isSafeInteger(request.ordinal) || request.ordinal < 1 || request.ordinal > 2147483647 ||
    request.association?.identity?.toolchainRevision !== TOOLCHAIN.revision || !request.record || (request.previous !== null && !request.previous)) throw new Error("Invalid captured solution view request");
  if ((request.ordinal === 1) !== (request.previous === null)) throw new Error("The selected solution requires its immediate predecessor, except for the first solution");
  const data = new ResultDataset(request.association, request.declarations);
  data.append(request.association, request.previous ? [request.previous, request.record] : [request.record]);
  const bytes = encode(request, data);
  if (options.signal?.aborted) throw new Error("Solution view cancelled");
  const directory = await mkdtemp(path.join(tmpdir(), "clafer-view-"));
  try {
    const source = path.join(directory, "input.bin"), output = path.join(directory, "views.bin"); await writeFile(source, bytes);
    const process = await runProcess(installation.java ?? "java", ["-cp", [path.resolve(import.meta.dirname, "../dist/native"), installation.compilerJar].join(path.delimiter), "org.clafer.workbench.WorkbenchSolutionViews", source, output],
      { cwd: directory, ...(options.signal ? { signal: options.signal } : {}), timeoutMs: options.timeoutMs ?? 15_000, maxOutputBytes: MAX_BYTES });
    if (process.end !== "exited" || process.code !== 0) throw new Error(process.error ?? (process.stderr || `Native solution view ${process.end}`));
    if ((await stat(output)).size > MAX_BYTES) throw new Error("Native solution views exceed 16 MiB; raw records remain available");
    const native = decode(await readFile(output));
    const graph = async (name: string, text: string, dot: string): Promise<SolutionViewArtifacts> => {
      const file = path.join(directory, name + ".dot"); await writeFile(file, dot);
      const rendered = await runProcess("dot", ["-Tsvg", "-Gfontsize=9", "-Nfontsize=9", "-Efontsize=9", file], { cwd: directory, ...(options.signal ? { signal: options.signal } : {}), timeoutMs: options.timeoutMs ?? 15_000, maxOutputBytes: MAX_BYTES });
      return { text, dot, svg: rendered.end === "exited" && rendered.code === 0 ? rendered.stdout : null,
        previewError: rendered.end === "exited" && rendered.code === 0 ? null : `Graph preview unavailable: ${rendered.error ?? (rendered.stderr || rendered.end)}. DOT and text remain available.` };
    };
    const full = await graph("full", native.text, native.dot), diff = await graph("diff", native.diffText, native.diffDot);
    if (options.signal?.aborted) throw new Error("Solution view cancelled");
    return { association: data.association, ordinal: request.ordinal, record: data.records.at(-1)!.record, previous: request.previous ? data.records[0]!.record : null, full, diff };
  } finally { await rm(directory, { recursive: true, force: true }); }
}
