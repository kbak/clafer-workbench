import type { SolutionRecord } from "../toolchain/contract.ts";
import { binary64, decimal, rational } from "./exact.ts";
import { losslessJson, object } from "./json.ts";
import { ResultSchema } from "./schema.ts";
import type { ResultDeclaration } from "./schema.ts";
import { decodeSavedRun } from "./saved-run.ts";

export const DATA_BYTES = 64 * 1024 * 1024;

interface ParsedTextNode {
  readonly rawId: string;
  readonly canonicalId: string;
  readonly declaration: ResultDeclaration;
  readonly rawValue: string | null;
  readonly separator: "->" | "=" | null;
  readonly children: ParsedTextNode[];
}

function gcdBigInt(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a, y = b < 0n ? -b : b;
  while (y !== 0n) { const t = x % y; x = y; y = t; }
  return x === 0n ? 1n : x;
}

// Native text does not escape line breaks or declaration-like string contents.
// Only the legacy JSON-quoted encoding has an unambiguous string boundary.
function decodeLegacyString(text: string, separator: "->" | "=" | null): string {
  const trimmed = text.trim();
  if (separator !== "=" || !trimmed.startsWith('"')) {
    throw new Error("Ambiguous string in native text data. Import native JSON .data or a paired .clafer-run.json file; legacy strings must use JSON quotes after '='.");
  }
  const parsed = losslessJson(trimmed);
  if (typeof parsed !== "string") throw new Error("Malformed string literal in legacy saved data");
  return parsed;
}

interface ExpansionBudget { remaining: bigint }

// [impl->req~result-values~1]
// [impl->req~saved-results~1]
function encodeTypedValue(rawValue: string | null, separator: "->" | "=" | null, decl: ResultDeclaration, schema: ResultSchema, idMap: ReadonlyMap<string, string>, budget: ExpansionBudget): string | null {
  const reference = schema.reference(decl.uid);
  if (rawValue === null) {
    return null;
  }
  if (!reference) throw new Error(`Unexpected value on feature ${decl.uid} in legacy saved data`);
  const type = reference.primitive === "integer" ? "int" : reference.primitive;
  if (type === "string") return JSON.stringify(decodeLegacyString(rawValue, separator));
  const value = rawValue.trim();
  if (!value) throw new Error(`Empty value on ${decl.uid} in legacy saved data`);
  if (type === null) {
    const target = idMap.get(value) ?? value;
    return JSON.stringify(target);
  }
  if (type === "int") {
    if (!/^-?(?:0|[1-9][0-9]*)$/u.test(value)) throw new Error(`Invalid integer value in legacy saved data: ${value}`);
    return value;
  }
  if (type === "decimal") {
    decimal(value);
    return value;
  }
  if (type === "double") {
    if (value === "NaN" || value === "Infinity" || value === "-Infinity") {
      return JSON.stringify({ type: "double", value });
    }
    binary64(value);
    return value;
  }
  if (type === "real") {
    if (value.startsWith("(root-obj ")) return JSON.stringify({ type: "real", exact: value });
    if (value.includes("/")) {
      rational(value);
      return JSON.stringify({ type: "real", exact: value });
    }
    // Exact decimal literal on a real declaration converts to exact reduced fraction string.
    const exact = decimal(value);
    if (exact.numerator === 0n) return JSON.stringify({ type: "real", exact: "0" });
    // Check before exponentiation; the byte-size limit on the input cannot bound
    // an exponent's expanded size. Also bound expansion across the entire import.
    if (exact.exponent < -10000n || exact.exponent > 10000n) {
      throw new Error("Real value in legacy text data exceeds the supported decimal expansion (−10000 to 10000). Import native JSON .data or a paired saved run.");
    }
    const expansion = exact.exponent < 0n ? -exact.exponent : exact.exponent;
    if (expansion > budget.remaining) throw new Error("Legacy text numeric expansion exceeds the 64 MiB import budget");
    budget.remaining -= expansion;
    const num = exact.exponent >= 0n ? exact.numerator * 10n ** exact.exponent : exact.numerator;
    const den = exact.exponent < 0n ? 10n ** -exact.exponent : 1n;
    const g = gcdBigInt(num, den);
    const rn = num / g, rd = den / g;
    return JSON.stringify({ type: "real", exact: rd === 1n ? rn.toString() : `${rn}/${rd}` });
  }
  if (/^bv[1-9][0-9]*$/u.test(type)) {
    const width = Number(type.slice(2));
    const digits = Math.ceil(width / 4);
    let unsigned: bigint;
    if (/^0[xX][0-9a-fA-F]+$/u.test(value)) unsigned = BigInt(value);
    else if (/^(?:0|[1-9][0-9]*)$/u.test(value)) unsigned = BigInt(value);
    else throw new Error(`Invalid bitvector value in legacy saved data: ${value}`);
    if (unsigned >= 1n << BigInt(width)) throw new Error(`Bitvector value exceeds width ${width}: ${value}`);
    const hex = "0x" + unsigned.toString(16).padStart(digits, "0");
    return JSON.stringify({ type: "bv", width, hex, unsigned: unsigned.toString() });
  }
  throw new Error(`Unsupported reference type in legacy saved data: ${type}`);
}

function resolveDeclaration(rawName: string, parentUid: string | null, schema: ResultSchema): ResultDeclaration {
  const candidates = schema.children(parentUid);
  const exact = candidates.filter(d => d.uid === rawName);
  if (exact.length === 1) return exact[0]!;
  const legacyPrefix = /^c[0-9]+_(.+)$/u.exec(rawName);
  const stripped = legacyPrefix ? legacyPrefix[1]! : rawName;
  const byUid = candidates.filter(d => d.uid === stripped);
  if (byUid.length === 1) return byUid[0]!;
  const byLeaf = candidates.filter(d => d.path.at(-1) === stripped);
  if (byLeaf.length === 1) return byLeaf[0]!;
  if (byLeaf.length > 1) throw new Error(`Ambiguous declaration name in legacy saved data: ${rawName}`);
  throw new Error(`Unknown declaration in legacy saved data: ${rawName}`);
}

function parseLegacyLine(line: string): {
  indent: number;
  indentChar: " " | "\t" | null;
  rawId: string;
  rawName: string;
  counter: string | null;
  rawValue: string | null;
  separator: "->" | "=" | null;
} {
  const indentMatch = /^([ \t]*)/u.exec(line)!;
  const rawIndent = indentMatch[1]!;
  if (rawIndent.includes(" ") && rawIndent.includes("\t")) {
    throw new Error("Mixed tabs and spaces in legacy saved data indentation");
  }
  const indent = rawIndent.length;
  const indentChar = indent === 0 ? null : rawIndent[0] as " " | "\t";
  const rest = line.slice(rawIndent.length);
  const tokenMatch = /^([^\s:=]+?)(?=\s|:|=|->|$)(.*)$/u.exec(rest);
  if (!tokenMatch) throw new Error(`Malformed line in legacy saved data: ${rest.trim()}`);
  const rawId = tokenMatch[1]!;
  let tail = tokenMatch[2]!.trimStart();
  const idParts = /^([^$]+)(?:\$([0-9]+))?$/u.exec(rawId);
  if (!idParts) throw new Error(`Invalid concrete identity in legacy saved data: ${rawId}`);
  const rawName = idParts[1]!, counter = idParts[2] ?? null;

  let rawValue: string | null = null;
  let separator: "->" | "=" | null = null;
  if (tail.trim()) {
    // Supported forms:
    // 1. ": super = value" | ": super -> value" | ": super"
    // 2. "-> value" (0.6.2 SolutionView / InstanceClafer)
    // 3. "= value" (legacy Choco / ClaferIG)
    if (tail.startsWith(":")) {
      const afterColon = tail.slice(1).trimStart();
      const superMatch = /^([^\s:=]+?)(?=\s|:|=|->|$)(.*)$/u.exec(afterColon);
      if (!superMatch) throw new Error(`Malformed super annotation in legacy saved data: ${rest.trim()}`);
      tail = superMatch[2]!.trimStart();
    }
    if (tail.startsWith("->")) {
      separator = "->";
      const afterArrow = tail.slice(2);
      if (!afterArrow.length) throw new Error(`Missing value after '->' in legacy saved data: ${rest.trim()}`);
      // 0.6.2 SolutionView emits " -> " + value; preserve exact string payload after one leading space.
      rawValue = afterArrow.startsWith(" ") ? afterArrow.slice(1) : afterArrow;
      tail = "";
    } else if (tail.startsWith("=")) {
      separator = "=";
      rawValue = tail.slice(1).trim();
      if (!rawValue.length) throw new Error(`Empty value in legacy saved data: ${rest.trim()}`);
      tail = "";
    } else if (tail.trim()) {
      throw new Error(`Unexpected trailing syntax in legacy saved data: ${rest.trim()}`);
    }
  }
  return { indent, indentChar, rawId, rawName, counter, rawValue, separator };
}

function serializeNode(node: ParsedTextNode, schema: ResultSchema, idMap: ReadonlyMap<string, string>, budget: ExpansionBudget): string {
  const d = node.declaration, shape = d.shape;
  const parts: string[] = [
    `"ident":${JSON.stringify(d.path.at(-1)!)}`,
    `"uid":${JSON.stringify(node.canonicalId)}`,
  ];
  if (shape.super !== null) parts.push(`"super":${JSON.stringify(shape.super)}`);
  if (shape.wireReference !== null) parts.push(`"reference":${JSON.stringify(shape.wireReference)}`);
  parts.push(`"cardMin":${shape.cardinality.min}`, `"cardMax":${shape.cardinality.max}`);
  const encodedValue = encodeTypedValue(node.rawValue, node.separator, d, schema, idMap, budget);
  if (encodedValue !== null) parts.push(`"value":${encodedValue}`);
  parts.push(`"elements":[${node.children.map(c => serializeNode(c, schema, idMap, budget)).join(",")}]`);
  return `{${parts.join(",")}}`;
}

// [impl->req~saved-results~1]
function parseLegacyTextData(text: string, schema: ResultSchema): readonly SolutionRecord[] {
  const budget: ExpansionBudget = { remaining: BigInt(DATA_BYTES) };
  const lines = text.replace(/\r\n/gu, "\n").split("\n");
  const records: SolutionRecord[] = [];
  let i = 0;
  while (i < lines.length) {
    while (i < lines.length && !lines[i]!.trim()) i++;
    if (i >= lines.length) break;
    const begin = /^=== Instance ([0-9]+) Begin ===$/u.exec(lines[i]!.trim());
    if (!begin) throw new Error(`Unexpected line outside instance block in legacy saved data: ${lines[i]!.trim()}`);
    const instanceNumber = begin[1]!;
    i++;
    const body: string[] = [];
    let closed = false;
    while (i < lines.length) {
      const trimmed = lines[i]!.trim();
      const end = /^--- Instance ([0-9]+) End ---$/u.exec(trimmed);
      if (end) {
        if (end[1] !== instanceNumber) throw new Error(`Mismatched instance end marker: expected ${instanceNumber}, got ${end[1]}`);
        closed = true;
        i++;
        break;
      }
      if (/^=== Instance [0-9]+ Begin ===$/u.test(trimmed)) {
        throw new Error(`Truncated legacy instance ${instanceNumber}: missing End marker before next instance`);
      }
      if (trimmed) body.push(lines[i]!);
      i++;
    }
    if (!closed) throw new Error(`Truncated legacy instance ${instanceNumber}: missing End marker`);
    if (!body.length) throw new Error(`Empty legacy instance ${instanceNumber}`);

    const roots: ParsedTextNode[] = [];
    const stack: { indent: number; node: ParsedTextNode }[] = [];
    const idMap = new Map<string, string>();
    const seenCanonical = new Set<string>();
    let blockIndentChar: " " | "\t" | null = null;
    for (const rawLine of body) {
      const parsed = parseLegacyLine(rawLine);
      if (parsed.indentChar !== null) {
        if (blockIndentChar === null) blockIndentChar = parsed.indentChar;
        else if (blockIndentChar !== parsed.indentChar) {
          throw new Error(`Mixed tab and space indentation within legacy instance ${instanceNumber}`);
        }
      }
      if (!stack.length) {
        if (parsed.indent !== 0) throw new Error(`Top-level clafer in instance ${instanceNumber} must not be indented`);
      } else {
        const topIndent = stack.at(-1)!.indent;
        if (parsed.indent <= topIndent) {
          while (stack.length && stack.at(-1)!.indent > parsed.indent) stack.pop();
          if (stack.length && stack.at(-1)!.indent !== parsed.indent) {
            throw new Error(`Inconsistent indentation in legacy instance ${instanceNumber}`);
          }
          stack.pop();
        }
      }
      const parentNode = stack.at(-1)?.node ?? null;
      const declaration = resolveDeclaration(parsed.rawName, parentNode?.declaration.uid ?? null, schema);
      const canonicalId = parsed.counter !== null ? `${declaration.uid}$${parsed.counter}` : declaration.uid;
      if (seenCanonical.has(canonicalId)) throw new Error(`Duplicate concrete identity in legacy instance ${instanceNumber}: ${canonicalId}`);
      seenCanonical.add(canonicalId);
      if (!idMap.has(parsed.rawId)) idMap.set(parsed.rawId, canonicalId);
      const node: ParsedTextNode = {
        rawId: parsed.rawId,
        canonicalId,
        declaration,
        rawValue: parsed.rawValue,
        separator: parsed.separator,
        children: [],
      };
      if (parentNode) parentNode.children.push(node);
      else roots.push(node);
      stack.push({ indent: parsed.indent, node });
    }
    const json = `{"elements":[${roots.map(r => serializeNode(r, schema, idMap, budget)).join(",")}]}`;
    records.push(Object.freeze({ kind: "instance", json }));
  }
  if (!records.length) throw new Error("No instances in the selected file");
  return Object.freeze(records);
}

// [impl->req~model-data~1]
// [impl->req~saved-results~1]
export function savedData(text: string, schema?: ResultSchema): readonly SolutionRecord[] {
  if (new TextEncoder().encode(text).length > DATA_BYTES) throw new Error("Saved data exceeds the 64 MiB import limit");
  const clean = text.replace(/^\uFEFF/u, "");
  const trimmed = clean.trimStart();
  if (!trimmed.length) throw new Error("No instances in the selected file");
  if (trimmed.startsWith("=== Instance ")) {
    if (!schema) throw new Error("Legacy text .data import requires a loaded model schema");
    return parseLegacyTextData(clean, schema);
  }
  if (!trimmed.startsWith("{")) {
    throw new Error("Expected original native JSON instances, a paired saved-run bundle, or legacy text === Instance N Begin === blocks");
  }

  const records: SolutionRecord[] = []; let at = 0;
  while (at < clean.length) {
    while (/[ \t\r\n]/u.test(clean[at] ?? "") && at < clean.length) at++;
    if (at === clean.length) break;
    if (clean[at] !== "{") throw new Error("Expected original native JSON instances; unexpected or legacy text remains in the file");
    const start = at, stack: string[] = []; let quoted = false, escaped = false;
    do {
      const c = clean[at++];
      if (quoted) { if (escaped) escaped = false; else if (c === "\\") escaped = true; else if (c === '"') quoted = false; }
      else if (c === '"') quoted = true;
      else if (c === "{" || c === "[") { stack.push(c === "{" ? "}" : "]"); if (stack.length > 512) throw new Error("Saved data exceeds the JSON nesting limit"); }
      else if (c === "}" || c === "]") { if (stack.pop() !== c) throw new Error("Malformed saved instance"); }
    } while (at < clean.length && (quoted || stack.length));
    if (quoted || stack.length) throw new Error("Incomplete saved instance at the end of the file");
    const json = clean.slice(start, at), value = object(losslessJson(json));
    // Detect the parsed top-level format independently of JSON property order.
    if (!records.length && value.format === "clafer-workbench-run") {
      const bundle = decodeSavedRun(trimmed);
      if (schema && !schema.compatibleWith(new ResultSchema(bundle.declarations.declarations))) {
        throw new Error("The paired saved run has a different captured declaration schema; existing analysis retained");
      }
      if (!bundle.records.length) throw new Error("The saved run contains no instances to append");
      if (bundle.records.some(r => r.kind !== "instance")) throw new Error("Optimization imports require static native instances");
      return bundle.records;
    }
    if (!Array.isArray(value.elements) || Object.hasOwn(value, "states")) throw new Error("Optimization imports require static native instances");
    records.push(Object.freeze({ kind: "instance", json }));
  }
  if (!records.length) throw new Error("No instances in the selected file");
  return Object.freeze(records);
}
