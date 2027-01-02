import type { DeclarationMetadata } from "../sessions/contract.ts";
import type { RunIdentity, SolutionRecord } from "../toolchain/contract.ts";
import { binary64, decimal, rational } from "./exact.ts";
import type { ExactNumber } from "./exact.ts";
import { array, fields, integer, JsonNumber, losslessJson, object, string } from "./json.ts";
import type { JsonValue } from "./json.ts";
import { ResultSchema } from "./schema.ts";
import type { ResultDeclaration } from "./schema.ts";

export interface ResultAssociation { readonly identity: RunIdentity; readonly closureDigest: string }
export type ResultValue =
  | { readonly kind: "presence" | "unavailable" }
  | { readonly kind: "number"; readonly type: "int" | "decimal" | "real" | "double"; readonly text: string; readonly exact: ExactNumber }
  | { readonly kind: "string"; readonly text: string }
  | { readonly kind: "reference"; readonly target: string }
  | { readonly kind: "algebraic"; readonly text: string }
  | { readonly kind: "double-special"; readonly text: "NaN" | "Infinity" | "-Infinity" }
  | { readonly kind: "bitvector"; readonly width: number; readonly hex: string; readonly unsigned: string };
export interface ResultNode {
  readonly id: string;
  readonly parent: string | null;
  readonly declarationUid: string;
  readonly concretePath: readonly string[];
  /** Concrete containment projected through inheritance; not the declaration's own path. */
  readonly projectionPath: readonly string[];
  readonly value: ResultValue;
}
export interface ResultVariant {
  readonly id: string;
  readonly ordinal: number;
  readonly record: SolutionRecord;
  readonly states: readonly ResultState[];
  /** Native zero-based loop target, or null for a static instance. */
  readonly loop: number | null;
}

// [impl->req~result-values~1]
function valueOf(input: JsonValue | undefined, d: ResultDeclaration, schema: ResultSchema): ResultValue {
  const reference = schema.reference(d.uid);
  if (input === undefined) return Object.freeze({ kind: reference === null ? "presence" : "unavailable" });
  if (!reference) throw new Error(`Unexpected value on feature ${d.uid}`);
  const type = reference.primitive === "integer" ? "int" : reference.primitive;
  if (type === "string") return Object.freeze({ kind: "string", text: string(input) });
  if (type === null) return Object.freeze({ kind: "reference", target: string(input) });
  if (type === "int" || type === "decimal" || type === "double") {
    if (input instanceof JsonNumber) {
      if (type === "int" && !/^-?(?:0|[1-9][0-9]*)$/u.test(input.text)) throw new Error("Invalid integer value");
      return Object.freeze({ kind: "number", type, text: input.text, exact: type === "double" ? binary64(input.text) : decimal(input.text) });
    }
    if (type === "decimal" && typeof input === "string") {
      // Choco writes BigDecimal as a JSON string token; accept only exact decimal grammar for captured decimal declarations.
      return Object.freeze({ kind: "number", type, text: input, exact: decimal(input) });
    }
    if (type === "double") {
      const data = object(input); fields(data, ["type", "value"]);
      if (data.type === "double") {
        if (data.value === "NaN" || data.value === "Infinity" || data.value === "-Infinity") {
          return Object.freeze({ kind: "double-special", text: data.value });
        }
        if (data.value instanceof JsonNumber) {
          return Object.freeze({ kind: "number", type: "double", text: data.value.text, exact: binary64(data.value.text) });
        }
      }
    }
    throw new Error(`Invalid ${type} value`);
  }
  if (type === "real") {
    const data = object(input); fields(data, ["type", "exact"]);
    if (data.type !== "real") throw new Error("Invalid exact real encoding");
    const text = string(data.exact);
    if (text.startsWith("(root-obj ")) {
      // Native algebraic expressions are opaque; preserve them without inventing an order.
      let depth = 0;
      for (let i = 0; i < text.length; i++) {
        if (text[i] === "(") depth++;
        if (text[i] === ")") depth--;
        if (depth <= 0 && i !== text.length - 1) throw new Error("Malformed algebraic expression");
      }
      if (depth !== 0 || !text.endsWith(")")) throw new Error("Malformed algebraic expression");
      return Object.freeze({ kind: "algebraic", text });
    }
    return Object.freeze({ kind: "number", type, text, exact: rational(text) });
  }
  if (/^bv[1-9][0-9]*$/u.test(type)) {
    const data = object(input); fields(data, ["type", "width", "hex"], ["unsigned"]);
    const width = integer(data.width), hex = string(data.hex);
    if (data.type !== "bv" || width < 1 || width > 65536 || String(width) !== type.slice(2) ||
      !/^0x[0-9a-fA-F]+$/u.test(hex) || hex.length - 2 !== Math.ceil(width / 4)) {
      throw new Error("Invalid bitvector value");
    }
    const parsedHex = BigInt(hex);
    if (parsedHex >= 1n << BigInt(width)) throw new Error("Invalid bitvector value");
    const unsigned = data.unsigned === undefined ? parsedHex.toString() : string(data.unsigned);
    if (!/^(?:0|[1-9][0-9]*)$/u.test(unsigned) || BigInt(unsigned) !== parsedHex) {
      throw new Error("Invalid bitvector value");
    }
    return Object.freeze({ kind: "bitvector", width, hex, unsigned });
  }
  throw new Error(`Unsupported result value type: ${type}`);
}

// [impl->req~result-schema~1]
// [impl->req~result-store~1]
export class ResultState {
  readonly nodes: readonly ResultNode[];
  readonly #byId = new Map<string, ResultNode>();
  readonly #byPath = new Map<string, readonly ResultNode[]>();
  constructor(input: JsonValue, schema: ResultSchema) {
    const data = object(input); fields(data, ["elements"], ["formatVersion"]);
    const formatVersion = data.formatVersion === undefined ? 1 : integer(data.formatVersion);
    if (formatVersion !== 1 && formatVersion !== 2) throw new Error(`Unsupported JSON instance format version: ${formatVersion}`);
    const nodes: ResultNode[] = [], paths = new Map<string, ResultNode[]>();
    const visit = (raw: JsonValue, parent: ResultNode | null): void => {
      const item = object(raw);
      if (formatVersion === 2) {
        fields(item, ["uid", "declarationUid", "elements"], ["ident", "super", "reference", "cardMin", "cardMax", "value"]);
      } else {
        fields(item, ["ident", "uid", "cardMin", "cardMax", "elements"], ["declarationUid", "super", "reference", "value"]);
      }
      const id = string(item.uid);
      if (!id) throw new Error("Empty concrete identity");
      const declaration = item.declarationUid !== undefined
        ? schema.declaration(string(item.declarationUid))
        : schema.concrete(id);
      const shape = declaration.shape;
      if (this.#byId.has(id)) throw new Error(`Duplicate concrete identity: ${id}`);
      const projectionPath = Object.freeze([...(parent?.projectionPath ?? []), declaration.uid]);
      if (!schema.hasChild(parent?.declarationUid ?? null, declaration.uid)) throw new Error(`Unknown declaration path: ${JSON.stringify(projectionPath)}`);
      const sameWireReference = (actual: JsonValue | undefined, expected: string | null): boolean => {
        const raw = actual ?? null;
        if (raw === expected) return true;
        const intAlias = (a: string, b: string) => (a === "int" || a === "integer") && (b === "int" || b === "integer");
        if (typeof raw === "string" && typeof expected === "string") return intAlias(raw, expected);
        if (expected === null && typeof raw === "string") {
          const resolved = schema.reference(declaration.uid);
          if (!resolved) return false;
          if (resolved.primitive !== null) return raw === resolved.primitive || intAlias(raw, resolved.primitive);
          if (resolved.targets.length === 1) return raw === resolved.targets[0];
        }
        return false;
      };
      if (formatVersion === 2) {
        if ((item.ident !== undefined && string(item.ident) !== declaration.path.at(-1)) ||
          (item.super !== undefined && (item.super ?? null) !== shape.super) ||
          (item.reference !== undefined && !sameWireReference(item.reference, shape.wireReference)) ||
          (item.cardMin !== undefined && integer(item.cardMin) !== shape.cardinality.min) ||
          (item.cardMax !== undefined && integer(item.cardMax) !== shape.cardinality.max)) {
          throw new Error(`Result metadata disagrees with declaration ${declaration.uid}`);
        }
      } else if (string(item.ident) !== declaration.path.at(-1) || (item.super ?? null) !== shape.super ||
        !sameWireReference(item.reference, shape.wireReference) || integer(item.cardMin) !== shape.cardinality.min || integer(item.cardMax) !== shape.cardinality.max) {
        throw new Error(`Result metadata disagrees with declaration ${declaration.uid}`);
      }
      const node = Object.freeze({ id, parent: parent?.id ?? null, declarationUid: declaration.uid,
        concretePath: Object.freeze([...(parent?.concretePath ?? []), id]), projectionPath, value: valueOf(item.value, declaration, schema) });
      this.#byId.set(id, node); nodes.push(node);
      const key = JSON.stringify(projectionPath), values = paths.get(key) ?? []; values.push(node); paths.set(key, values);
      for (const child of array(item.elements)) visit(child, node);
    };
    for (const raw of array(data.elements)) visit(raw, null);
    // Forward references are legal, but must resolve within this state.
    for (const node of nodes) {
      if (node.value.kind !== "reference") continue;
      const target = this.#byId.get(node.value.target), allowed = schema.reference(node.declarationUid)!.targets;
      if (!target) throw new Error(`Unresolved concrete reference: ${node.value.target}`);
      if (allowed.length && !schema.lineage(target.declarationUid).some(d => allowed.includes(d.uid))) {
        throw new Error(`Incompatible concrete reference: ${node.value.target}`);
      }
    }
    this.nodes = Object.freeze(nodes);
    for (const [key, values] of paths) this.#byPath.set(key, Object.freeze(values));
    Object.freeze(this);
  }
  node(id: string): ResultNode | undefined { return this.#byId.get(id); }
  occurrences(projectionPath: readonly string[]): readonly ResultNode[] { return this.#byPath.get(JSON.stringify(projectionPath)) ?? emptyNodes; }
}
const emptyNodes: readonly ResultNode[] = Object.freeze([]);

function parseRecord(record: SolutionRecord, schema: ResultSchema, id: string, ordinal: number): ResultVariant {
  if (!record || typeof record.json !== "string" || (record.kind !== "instance" && record.kind !== "trace")) throw new Error("Invalid result record");
  const input = object(losslessJson(record.json));
  let states: readonly ResultState[], loop: number | null = null;
  if (record.kind === "instance") states = [new ResultState(input, schema)];
  else {
    fields(input, ["states", "loop"]);
    const rawStates = array(input.states); loop = integer(input.loop);
    if (!rawStates.length || loop < 0 || loop >= rawStates.length) throw new Error("Invalid trace loop target");
    states = rawStates.map(state => new ResultState(state, schema));
  }
  return Object.freeze({ id, ordinal, record: Object.freeze({ kind: record.kind, json: record.json }), states: Object.freeze(states), loop });
}

// [impl->req~result-schema~1]
// [impl->req~result-store~1]
export class ResultDataset {
  readonly association: ResultAssociation;
  readonly schema: ResultSchema;
  readonly qualityAttributes: readonly string[];
  #records: readonly ResultVariant[] = Object.freeze([]);
  readonly #byId = new Map<string, ResultVariant>();
  readonly #removed = new Set<string>();
  readonly #undo: string[] = [];
  constructor(association: ResultAssociation, metadata: DeclarationMetadata) {
    const id = association.identity;
    if (!association.closureDigest || !id.runId || !id.documentId || !id.sourceDigest || !id.toolchainRevision || !Number.isSafeInteger(id.revision) || id.revision < 0) {
      throw new Error("A complete result/source association is required");
    }
    if (metadata.error !== null) throw new Error(`Declaration metadata unavailable: ${metadata.error}`);
    this.schema = new ResultSchema(metadata.declarations);
    const attributes = metadata.qualityAttributes ?? [];
    if (!Array.isArray(attributes) || attributes.some(uid => typeof uid !== "string")) throw new Error("Invalid quality metadata");
    for (const uid of attributes) this.schema.declaration(uid);
    this.qualityAttributes = Object.freeze([...new Set(attributes)]);
    this.association = Object.freeze({ identity: Object.freeze({ ...id }), closureDigest: association.closureDigest });
    Object.freeze(this);
  }
  get records(): readonly ResultVariant[] { return this.#records; }
  variant(id: string): ResultVariant | undefined { return this.#byId.get(id); }
  working(): readonly ResultVariant[] { return Object.freeze(this.#records.filter(record => !this.#removed.has(record.id))); }
  append(association: ResultAssociation, records: readonly SolutionRecord[]): readonly ResultVariant[] {
    const a = this.association.identity, b = association.identity;
    if (association.closureDigest !== this.association.closureDigest || a.runId !== b.runId || a.documentId !== b.documentId ||
      a.revision !== b.revision || a.sourceDigest !== b.sourceDigest || a.toolchainRevision !== b.toolchainRevision) throw new Error("Results belong to a different run/source/import capture");
    if (!Array.isArray(records)) throw new Error("Expected a result batch");
    const pending = Array.from(records, (record, index) => {
      const ordinal = this.#records.length + index + 1;
      return parseRecord(record, this.schema, JSON.stringify([a.runId, ordinal]), ordinal);
    });
    // Commit only after every record and every state has passed structural checks.
    this.#records = Object.freeze([...this.#records, ...pending]);
    for (const record of pending) this.#byId.set(record.id, record);
    return Object.freeze(pending);
  }
  remove(id: string): boolean {
    if (!this.#byId.has(id)) throw new Error("Unknown result identity");
    if (this.#removed.has(id)) return false;
    this.#removed.add(id); this.#undo.push(id); return true;
  }
  get canUndo(): boolean { return this.#undo.length > 0; }
  undo(): string | null {
    const id = this.#undo.pop(); if (id === undefined) return null;
    this.#removed.delete(id); return id;
  }
  exportRecords(membership: "retained" | "working"): readonly SolutionRecord[] {
    return Object.freeze((membership === "retained" ? this.#records : this.working()).map(variant => variant.record));
  }
}
