import type { SolutionRecord } from "../toolchain/contract.ts";
import { binary64, decimal, rational } from "./exact.ts";
import { fields, integer, losslessJson, object } from "./json.ts";
import { ResultSchema } from "./schema.ts";
import type { ResultDeclaration } from "./schema.ts";
import { decodeSavedRun } from "./saved-run.ts";

export const DATA_BYTES = 64 * 1024 * 1024;
const REPL_PROMPTS = ["Choco>", "Alloy>", "Z3>", "ClaferChocoIG>", "claferIG>", "ClaferZ3IG>"] as const;

type LegacySeparator = "->" | "->=" | "=" | null;

interface ParsedTextNode {
  readonly rawId: string;
  readonly canonicalId: string;
  readonly qualified: boolean;
  readonly declaration: ResultDeclaration;
  readonly declaredType: string | null;
  readonly rawValue: string | null;
  readonly separator: LegacySeparator;
  readonly children: ParsedTextNode[];
}

function gcdBigInt(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a, y = b < 0n ? -b : b;
  while (y !== 0n) { const t = x % y; x = y; y = t; }
  return x === 0n ? 1n : x;
}

// Native text does not escape line breaks or declaration-like string contents.
// Only the legacy JSON-quoted encoding has an unambiguous string boundary.
function decodeLegacyString(text: string, separator: LegacySeparator): string {
  const trimmed = text.trim();
  if (separator !== "=" || !trimmed.startsWith('"')) {
    throw new Error("Ambiguous string in native text data. Import native JSON .data or a paired .clafer-run.json file; legacy strings must use JSON quotes after '='.");
  }
  const parsed = losslessJson(trimmed);
  if (typeof parsed !== "string") throw new Error("Malformed string literal in legacy saved data");
  return parsed;
}

function matchesDeclaredType(declaredType: string, decl: ResultDeclaration, schema: ResultSchema): boolean {
  const reference = schema.reference(decl.uid);
  if (!reference) return false;
  const normalized = (t: string | null) => t === "integer" ? "int" : t;
  if (reference.primitive !== null) return normalized(declaredType) === normalized(reference.primitive);
  if (decl.shape.wireReference !== null && declaredType === decl.shape.wireReference) return true;
  if (reference.targets.includes(declaredType)) return true;
  const legacyPrefix = /^c[0-9]+_(.+)$/u.exec(declaredType);
  const stripped = legacyPrefix ? legacyPrefix[1]! : declaredType;
  if (reference.targets.includes(stripped)) return true;
  const matched = schema.declarations.filter(d => d.uid === declaredType || d.uid === stripped || d.path.at(-1) === stripped);
  if (!matched.length) return false;
  return matched.some(d => !reference.targets.length || schema.lineage(d.uid).some(anc => reference.targets.includes(anc.uid)));
}

interface ExpansionBudget { remaining: bigint }

// [impl->req~result-values~1]
// [impl->req~saved-results~1]
function encodeTypedValue(rawValue: string | null, separator: LegacySeparator, declaredType: string | null, decl: ResultDeclaration, schema: ResultSchema, idMap: ReadonlyMap<string, string>, budget: ExpansionBudget): string | null {
  const reference = schema.reference(decl.uid);
  if (rawValue === null) {
    return null;
  }
  if (!reference) throw new Error(`Unexpected value on feature ${decl.uid} in legacy saved data`);
  const type = reference.primitive === "integer" ? "int" : reference.primitive;
  if (type === "string") return JSON.stringify(decodeLegacyString(rawValue, separator));
  if (declaredType !== null && !matchesDeclaredType(declaredType, decl, schema)) {
    throw new Error(`Value type ${declaredType} disagrees with declaration ${decl.uid} in legacy saved data`);
  }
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
  declaredType: string | null;
  rawValue: string | null;
  separator: LegacySeparator;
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
  if (!/^[^$]+(?:\$[0-9]+)?(?:__[^$]+(?:\$[0-9]+)?)*$/u.test(rawId)) {
    throw new Error(`Invalid concrete identity in legacy saved data: ${rawId}`);
  }

  let declaredType: string | null = null;
  let rawValue: string | null = null;
  let separator: LegacySeparator = null;
  if (tail.trim()) {
    // Supported forms:
    // 1. ": super -> type = value" | ": super = value" | ": super -> value" | ": super"
    // 2. "-> type = value" (0.6.x Choco/Z3 --moo text)
    // 3. "-> value" (0.6.2 SolutionView / InstanceClafer)
    // 4. "= value" (pre-0.6 legacy Choco / ClaferIG)
    if (tail.startsWith(":")) {
      const afterColon = tail.slice(1).trimStart();
      const superMatch = /^([^\s:=]+?)(?=\s|:|=|->|$)(.*)$/u.exec(afterColon);
      if (!superMatch) throw new Error(`Malformed super annotation in legacy saved data: ${rest.trim()}`);
      tail = superMatch[2]!.trimStart();
    }
    if (tail.startsWith("->")) {
      const afterArrow = tail.slice(2);
      if (!afterArrow.length) throw new Error(`Missing value after '->' in legacy saved data: ${rest.trim()}`);
      const typedMatch = /^[ \t]+([^\s:="]+)[ \t]+=[ \t]*(.*)$/u.exec(afterArrow);
      if (typedMatch) {
        separator = "->=";
        declaredType = typedMatch[1]!;
        rawValue = typedMatch[2]!.trim();
        if (!rawValue.length) throw new Error(`Empty value in legacy saved data: ${rest.trim()}`);
      } else {
        separator = "->";
        // 0.6.2 SolutionView emits " -> " + value; preserve exact string payload after one leading space.
        rawValue = afterArrow.startsWith(" ") ? afterArrow.slice(1) : afterArrow;
      }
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
  return { indent, indentChar, rawId, declaredType, rawValue, separator };
}

function serializeNode(node: ParsedTextNode, schema: ResultSchema, idMap: ReadonlyMap<string, string>, budget: ExpansionBudget): string {
  const d = node.declaration, shape = d.shape;
  const parts: string[] = [
    `"ident":${JSON.stringify(d.path.at(-1)!)}`,
    `"uid":${JSON.stringify(node.canonicalId)}`,
  ];
  if (node.qualified) parts.push(`"declarationUid":${JSON.stringify(d.uid)}`);
  if (shape.super !== null) parts.push(`"super":${JSON.stringify(shape.super)}`);
  if (shape.wireReference !== null) parts.push(`"reference":${JSON.stringify(shape.wireReference)}`);
  parts.push(`"cardMin":${shape.cardinality.min}`, `"cardMax":${shape.cardinality.max}`);
  const encodedValue = encodeTypedValue(node.rawValue, node.separator, node.declaredType, d, schema, idMap, budget);
  if (encodedValue !== null) parts.push(`"value":${encodedValue}`);
  parts.push(`"elements":[${node.children.map(c => serializeNode(c, schema, idMap, budget)).join(",")}]`);
  return `{${parts.join(",")}}`;
}

function readLine(text: string, at: number): { line: string; next: number } {
  const nl = text.indexOf("\n", at);
  if (nl === -1) return { line: text.slice(at).replace(/\r$/u, ""), next: text.length };
  return { line: text.slice(at, nl).replace(/\r$/u, ""), next: nl + 1 };
}

// [impl->req~saved-results~1]
function parseLegacyBlock(text: string, startAt: number, schema: ResultSchema, budget: ExpansionBudget): { record: SolutionRecord; next: number } {
  const firstLine = readLine(text, startAt);
  const begin = /^=== Instance ([0-9]+) Begin ===$/u.exec(firstLine.line.trim());
  if (!begin) throw new Error(`Unexpected line outside instance block in legacy saved data: ${firstLine.line.trim()}`);
  const instanceNumber = begin[1]!;
  let at = firstLine.next;
  const body: string[] = [];
  let closed = false;
  while (at < text.length) {
    const { line, next } = readLine(text, at);
    at = next;
    const trimmed = line.trim();
    const end = /^--- Instance ([0-9]+) End ---$/u.exec(trimmed);
    if (end) {
      if (end[1] !== instanceNumber) throw new Error(`Mismatched instance end marker: expected ${instanceNumber}, got ${end[1]}`);
      closed = true;
      break;
    }
    if (/^=== Instance [0-9]+ Begin ===$/u.test(trimmed)) {
      throw new Error(`Truncated legacy instance ${instanceNumber}: missing End marker before next instance`);
    }
    if (trimmed) body.push(line);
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
    const qualifiedPrefix = parentNode ? `${parentNode.rawId}__` : null;
    const qualified = qualifiedPrefix !== null && parsed.rawId.startsWith(qualifiedPrefix);
    const localToken = qualified ? parsed.rawId.slice(qualifiedPrefix!.length) : parsed.rawId;
    const idParts = /^([^$]+)(?:\$([0-9]+))?$/u.exec(localToken);
    if (!idParts) throw new Error(`Invalid concrete identity in legacy saved data: ${parsed.rawId}`);
    const rawName = idParts[1]!, counter = idParts[2] ?? null;
    const declaration = resolveDeclaration(rawName, parentNode?.declaration.uid ?? null, schema);
    const canonicalId = qualified
      ? parsed.rawId
      : counter !== null ? `${declaration.uid}$${counter}` : declaration.uid;
    if (seenCanonical.has(canonicalId)) throw new Error(`Duplicate concrete identity in legacy instance ${instanceNumber}: ${canonicalId}`);
    seenCanonical.add(canonicalId);
    if (!idMap.has(parsed.rawId)) idMap.set(parsed.rawId, canonicalId);
    const node: ParsedTextNode = {
      rawId: parsed.rawId,
      canonicalId,
      qualified,
      declaration,
      declaredType: parsed.declaredType,
      rawValue: parsed.rawValue,
      separator: parsed.separator,
      children: [],
    };
    if (parentNode) parentNode.children.push(node);
    else roots.push(node);
    stack.push({ indent: parsed.indent, node });
  }
  const json = `{"elements":[${roots.map(r => serializeNode(r, schema, idMap, budget)).join(",")}]}`;
  return { record: Object.freeze({ kind: "instance", json }), next: at };
}

function scanJsonObject(text: string, start: number): number {
  let at = start;
  const stack: string[] = [];
  let quoted = false, escaped = false;
  do {
    const c = text[at++];
    if (quoted) { if (escaped) escaped = false; else if (c === "\\") escaped = true; else if (c === '"') quoted = false; }
    else if (c === '"') quoted = true;
    else if (c === "{" || c === "[") { stack.push(c === "{" ? "}" : "]"); if (stack.length > 512) throw new Error("Saved data exceeds the JSON nesting limit"); }
    else if (c === "}" || c === "]") { if (stack.pop() !== c) throw new Error("Malformed saved instance"); }
  } while (at < text.length && (quoted || stack.length));
  if (quoted || stack.length) throw new Error("Incomplete saved instance at the end of the file");
  return at;
}

/** Extract the verbatim JSON of states[0] from an already-validated single-state trace JSON object. */
function extractSingleStateJson(traceJson: string): string {
  const skipWs = (i: number) => { while (i < traceJson.length && /[ \t\r\n]/u.test(traceJson[i]!)) i++; return i; };
  const skipString = (i: number) => {
    i++; // opening quote
    while (i < traceJson.length) {
      const c = traceJson[i++]!;
      if (c === "\\") i++;
      else if (c === '"') return i;
    }
    throw new Error("Malformed saved trace");
  };
  const skipValue = (i: number): number => {
    i = skipWs(i);
    const c = traceJson[i];
    if (c === '"') return skipString(i);
    if (c === "{" || c === "[") return scanJsonObject(traceJson, i);
    while (i < traceJson.length && !/[,}\]\s]/u.test(traceJson[i]!)) i++;
    return i;
  };
  let at = skipWs(0);
  if (traceJson[at] !== "{") throw new Error("Malformed saved trace");
  at = skipWs(at + 1);
  while (at < traceJson.length && traceJson[at] !== "}") {
    const keyStart = at;
    at = skipString(at);
    const key = JSON.parse(traceJson.slice(keyStart, at)) as string;
    at = skipWs(at);
    if (traceJson[at] !== ":") throw new Error("Malformed saved trace");
    at = skipWs(at + 1);
    if (key === "states") {
      if (traceJson[at] !== "[") throw new Error("Malformed saved trace");
      const stateStart = skipWs(at + 1);
      if (traceJson[stateStart] !== "{") throw new Error("Malformed saved trace");
      const stateEnd = scanJsonObject(traceJson, stateStart);
      return traceJson.slice(stateStart, stateEnd);
    }
    at = skipValue(at);
    at = skipWs(at);
    if (traceJson[at] === ",") at = skipWs(at + 1);
  }
  throw new Error("Malformed saved trace");
}

function stripReplPrompt(text: string, at: number): number {
  for (const prompt of REPL_PROMPTS) {
    if (text.startsWith(prompt + " ", at)) return at + prompt.length + 1;
    if (text.startsWith(prompt, at)) {
      const after = text[at + prompt.length];
      if (after === undefined || after === "\n" || after === "\r") return at + prompt.length;
    }
  }
  return at;
}

// [impl->req~model-data~1]
// [impl->req~saved-results~1]
export function savedData(text: string, schema?: ResultSchema): readonly SolutionRecord[] {
  if (new TextEncoder().encode(text).length > DATA_BYTES) throw new Error("Saved data exceeds the 64 MiB import limit");
  const clean = text.replace(/^\uFEFF/u, "");
  if (!clean.trim().length) throw new Error("No instances in the selected file");

  const budget: ExpansionBudget = { remaining: BigInt(DATA_BYTES) };
  const records: SolutionRecord[] = [];
  let at = 0;
  let lineStart = true;

  while (at < clean.length) {
    while (at < clean.length && /[ \t\r\n]/u.test(clean[at]!)) {
      if (clean[at] === "\n" || clean[at] === "\r") lineStart = true;
      at++;
    }
    if (at >= clean.length) break;

    if (lineStart) {
      let stripped = stripReplPrompt(clean, at);
      while (stripped !== at) {
        at = stripped;
        while (at < clean.length && (clean[at] === " " || clean[at] === "\t")) at++;
        stripped = stripReplPrompt(clean, at);
      }
      if (at >= clean.length) break;
      if (clean[at] === "\n" || clean[at] === "\r") continue;
    }

    if (clean[at] === "{") {
      const start = at;
      at = scanJsonObject(clean, start);
      lineStart = false;
      const json = clean.slice(start, at), value = object(losslessJson(json));
      // Detect the parsed top-level format independently of JSON property order.
      if (!records.length && value.format === "clafer-workbench-run") {
        const bundle = decodeSavedRun(clean.slice(start).trim());
        if (schema && !schema.compatibleWith(new ResultSchema(bundle.declarations.declarations))) {
          throw new Error("The paired saved run has a different captured declaration schema; existing analysis retained");
        }
        if (!bundle.records.length) throw new Error("The saved run contains no instances to append");
        if (bundle.records.some(r => r.kind !== "instance")) throw new Error("Optimization imports require static native instances");
        return bundle.records;
      }
      if (Object.hasOwn(value, "states")) {
        fields(value, ["states", "loop"]);
        if (!Array.isArray(value.states) || value.states.length !== 1 || integer(value.loop) !== 0) {
          throw new Error("Optimization imports require static native instances or single-state traces");
        }
        const state0 = object(value.states[0]!);
        if (!Array.isArray(state0.elements)) throw new Error("Optimization imports require static native instances");
        records.push(Object.freeze({ kind: "instance", json: extractSingleStateJson(json) }));
        continue;
      }
      if (!Array.isArray(value.elements)) throw new Error("Optimization imports require static native instances");
      records.push(Object.freeze({ kind: "instance", json }));
      continue;
    }

    if (lineStart && clean.startsWith("=== Instance ", at)) {
      if (!schema) throw new Error("Legacy text .data import requires a loaded model schema");
      const parsed = parseLegacyBlock(clean, at, schema, budget);
      records.push(parsed.record);
      at = parsed.next;
      lineStart = true;
      continue;
    }

    if (records.length) {
      throw new Error(`Unexpected line outside instance record in saved data: ${readLine(clean, at).line.trim()}`);
    }
    throw new Error("Expected original native JSON instances, a paired saved-run bundle, or legacy text === Instance N Begin === blocks");
  }
  if (!records.length) throw new Error("No instances in the selected file");
  return Object.freeze(records);
}
