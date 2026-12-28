import type { ObjectiveDeclaration, ObjectiveProjection } from "../sessions/contract.ts";
import { binary64, compareExact, decimal } from "./exact.ts";
import type { ExactNumber } from "./exact.ts";
import type { ResultDataset, ResultNode, ResultVariant } from "./store.ts";
import type { ResultSchema } from "./schema.ts";

type NumericType = "int" | "decimal" | "real" | "double" | "bv";
type ResolvedNumericKind = { readonly type: "int" | "decimal" | "real" | "double" } | { readonly type: "bv"; readonly width: number };
interface NumberAtom { readonly kind: "number"; readonly type: NumericType; readonly width?: number; readonly exact: ExactNumber; readonly text: string }
type Atom = NumberAtom | { readonly kind: "object"; readonly node: ResultNode } | { readonly kind: "root" };
export type ObjectiveValue = NumberAtom | { readonly kind: "unavailable"; readonly reason: string };

const zero: NumberAtom = Object.freeze({ kind: "number", type: "int", exact: decimal("0"), text: "0" });
const one: NumberAtom = Object.freeze({ kind: "number", type: "int", exact: decimal("1"), text: "1" });
const UNARY_KINDS = new Set(["reference", "parent", "cardinality", "sum", "product", "negate", "min", "max", "not"]);
const NARY_KINDS = new Set(["union", "add", "subtract", "multiply", "divide", "and", "or"]);
const BINARY_KINDS = new Set(["difference", "intersection", "modulo", "implies", "iff", "xor", "eq", "ne", "in", "not-in", "lt", "le", "gt", "ge"]);
const BOOL_KINDS = new Set(["not", "quantify", "and", "or", "implies", "iff", "xor", "eq", "ne", "in", "not-in", "lt", "le", "gt", "ge"]);

function parseBvWidth(primitive: string | null): number | null {
  if (!primitive || !/^bv[1-9][0-9]*$/u.test(primitive)) return null;
  const width = Number(primitive.slice(2));
  return Number.isSafeInteger(width) && width >= 1 && width <= 65536 ? width : null;
}

function normalizeDecimal(text: string): string {
  return text.replace(/^\+/u, "").replace(/^(-?)0+(?=\d)/u, "$1").replace(/^(-?)\./u, "$10.");
}

// [impl->req~objective-values~1]
export function objectiveProjection(value: unknown, schema: ResultSchema, depth = 0): ObjectiveProjection {
  if (!value || typeof value !== "object" || depth > 512) throw new Error("Invalid objective projection");
  const p = value as Record<string, unknown>;
  const child = (v: unknown) => objectiveProjection(v, schema, depth + 1);
  const uid = () => { if (typeof p.uid !== "string") throw new Error("Invalid objective declaration"); schema.declaration(p.uid); return p.uid; };
  const kind = p.kind;
  if (typeof kind !== "string") throw new Error("Unknown objective projection");
  if (kind === "root" || kind === "empty") return Object.freeze({ kind });
  if (kind === "constant") {
    if (p.type === "bv") {
      if (typeof p.width !== "number" || !Number.isSafeInteger(p.width) || p.width < 1 || p.width > 65536 ||
        typeof p.text !== "string" || !/^(?:0|[1-9][0-9]*)$/u.test(p.text) || BigInt(p.text) >= 1n << BigInt(p.width)) {
        throw new Error("Invalid objective constant");
      }
      return Object.freeze({ kind, type: "bv", width: p.width, text: p.text });
    }
    if (p.type === "double") {
      if (typeof p.text !== "string") throw new Error("Invalid objective constant");
      const text = normalizeDecimal(p.text);
      binary64(text);
      return Object.freeze({ kind, type: "double", text });
    }
    if ((p.type !== "int" && p.type !== "decimal") || typeof p.text !== "string" || (p.type === "int" && !/^-?\d+$/u.test(p.text))) throw new Error("Invalid objective constant");
    const text = p.type === "decimal" ? normalizeDecimal(p.text) : p.text;
    decimal(text);
    return Object.freeze({ kind, type: p.type, text });
  }
  if (kind === "name") return Object.freeze({ kind, uid: uid() });
  if (kind === "join") return Object.freeze({ kind, left: child(p.left), uid: uid() });
  if (kind === "quantify") {
    if (p.quantifier !== "some" && p.quantifier !== "no" && p.quantifier !== "lone" && p.quantifier !== "one") throw new Error("Invalid objective quantifier");
    return Object.freeze({ kind, quantifier: p.quantifier, argument: child(p.argument) });
  }
  if (kind === "conditional") {
    return Object.freeze({ kind, condition: child(p.condition), then: child(p.then), otherwise: child(p.otherwise) });
  }
  if (UNARY_KINDS.has(kind)) {
    return Object.freeze({ kind: kind as Extract<ObjectiveProjection, { argument: ObjectiveProjection; quantifier?: never }>["kind"], argument: child(p.argument) });
  }
  if (NARY_KINDS.has(kind) || BINARY_KINDS.has(kind)) {
    if (!Array.isArray(p.arguments) || p.arguments.length < 2 || (BINARY_KINDS.has(kind) && p.arguments.length !== 2)) {
      throw new Error("Invalid objective operand list");
    }
    return Object.freeze({
      kind: kind as Extract<ObjectiveProjection, { arguments: readonly ObjectiveProjection[] }>["kind"],
      arguments: Object.freeze(p.arguments.map(child)),
    });
  }
  if (kind === "unavailable") {
    if (typeof p.reason !== "string" || !p.reason) throw new Error("Invalid objective-value diagnostic");
    return Object.freeze({ kind, reason: p.reason });
  }
  throw new Error("Unknown objective projection");
}

interface StaticShape {
  readonly declarations: Set<string>;
  readonly hasNumber: boolean;
  readonly hasInt: boolean;
  readonly hasDecimal: boolean;
  readonly hasReal: boolean;
  readonly hasDouble: boolean;
  readonly bvWidths: Set<number>;
  readonly hasRoot: boolean;
  readonly isBool: boolean;
}
const emptyNumericFlags = () => ({ hasInt: false, hasDecimal: false, hasReal: false, hasDouble: false, bvWidths: new Set<number>() });
const numShape = (flags: { hasInt?: boolean; hasDecimal?: boolean; hasReal?: boolean; hasDouble?: boolean; bvWidths?: Iterable<number> } = {}): StaticShape => ({
  declarations: new Set(),
  hasNumber: true,
  hasInt: flags.hasInt ?? false,
  hasDecimal: flags.hasDecimal ?? false,
  hasReal: flags.hasReal ?? false,
  hasDouble: flags.hasDouble ?? false,
  bvWidths: new Set(flags.bvWidths ?? []),
  hasRoot: false,
  isBool: false,
});
const kindToShape = (kind: ResolvedNumericKind): StaticShape => kind.type === "bv"
  ? numShape({ bvWidths: [kind.width] })
  : numShape({
    hasInt: kind.type === "int",
    hasDecimal: kind.type === "decimal",
    hasReal: kind.type === "real",
    hasDouble: kind.type === "double",
  });
const boolShape = (): StaticShape => ({ declarations: new Set(), hasNumber: false, ...emptyNumericFlags(), hasRoot: false, isBool: true });

function resolveNumericKind(flags: Pick<StaticShape, "hasInt" | "hasDecimal" | "hasReal" | "hasDouble" | "bvWidths">): ResolvedNumericKind {
  if (flags.bvWidths.size > 1) throw new Error("Bitvector operands must have the same bit width");
  if (flags.bvWidths.size === 1) {
    if (flags.hasInt || flags.hasDecimal || flags.hasReal || flags.hasDouble) {
      throw new Error("Cannot implicitly mix bitvector and non-bitvector numeric values");
    }
    return { type: "bv", width: [...flags.bvWidths][0]! };
  }
  if (flags.hasReal || (flags.hasDecimal && flags.hasDouble)) return { type: "real" };
  if (flags.hasDouble) return { type: "double" };
  if (flags.hasDecimal) return { type: "decimal" };
  return { type: "int" };
}

function checkProjectionTypes(projection: ObjectiveProjection, schema: ResultSchema): ReadonlyMap<ObjectiveProjection, StaticShape> {
  const shapes = new Map<ObjectiveProjection, StaticShape>();
  const instantiable = (uid: string): string[] => {
    const concrete = schema.declarations.filter(d => !d.abstract && schema.lineage(d.uid).some(a => a.uid === uid)).map(d => d.uid);
    return concrete.length ? concrete : [uid];
  };
  const requireNumeric = (shape: StaticShape): void => {
    if (shape.isBool || shape.declarations.size || shape.hasRoot) throw new Error("This objective does not provide numeric values");
  };
  const requireSetOrNum = (shape: StaticShape): void => {
    if (shape.isBool) throw new Error("Expected a set or numeric expression, not a constraint");
  };
  const checkBool = (p: ObjectiveProjection): void => {
    const shape = infer(p);
    if (shape.isBool) return;
    if (shape.hasNumber && !shape.declarations.size && !shape.hasRoot) throw new Error("Expected a constraint or set expression as condition");
  };
  const mergeFlags = (target: ReturnType<typeof emptyNumericFlags>, source: Pick<StaticShape, "hasInt" | "hasDecimal" | "hasReal" | "hasDouble" | "bvWidths">): void => {
    target.hasInt ||= source.hasInt;
    target.hasDecimal ||= source.hasDecimal;
    target.hasReal ||= source.hasReal;
    target.hasDouble ||= source.hasDouble;
    for (const w of source.bvWidths) target.bvWidths.add(w);
  };
  const addPrimitive = (flags: ReturnType<typeof emptyNumericFlags>, primitive: string | null, isProduct: boolean): void => {
    if (primitive === "int" || primitive === "integer") { flags.hasInt = true; return; }
    if (primitive === "decimal") {
      if (isProduct) throw new Error("Fixed-point decimal product depends on solver decimal scale; exact value unavailable");
      flags.hasDecimal = true; return;
    }
    if (primitive === "real") { flags.hasReal = true; return; }
    if (primitive === "double") { flags.hasDouble = true; return; }
    const width = parseBvWidth(primitive);
    if (width !== null) { flags.bvWidths.add(width); return; }
    throw new Error("This reference has no supported exact numeric or object value");
  };
  const foldType = (p: ObjectiveProjection, isProduct: boolean): ReturnType<typeof emptyNumericFlags> => {
    if (p.kind === "union") {
      const flags = emptyNumericFlags();
      for (const arg of p.arguments) mergeFlags(flags, foldType(arg, isProduct));
      resolveNumericKind(flags);
      return flags;
    }
    if (p.kind === "conditional") {
      checkBool(p.condition);
      const flags = emptyNumericFlags();
      mergeFlags(flags, foldType(p.then, isProduct));
      mergeFlags(flags, foldType(p.otherwise, isProduct));
      resolveNumericKind(flags);
      return flags;
    }
    const arg = infer(p);
    requireSetOrNum(arg);
    if ((arg.hasNumber || arg.hasRoot) && !arg.declarations.size) throw new Error("A numeric reference needs a concrete clafer instance");
    const flags = emptyNumericFlags();
    for (const uid of arg.declarations) {
      const ref = schema.reference(uid);
      if (!ref || ref.primitive === null) throw new Error("This reference has no supported exact numeric or object value");
      addPrimitive(flags, ref.primitive, isProduct);
    }
    resolveNumericKind(flags);
    return flags;
  };
  const infer = (p: ObjectiveProjection): StaticShape => {
    const cached = shapes.get(p);
    if (cached) return cached;
    const shape = inferShape(p);
    shapes.set(p, shape);
    return shape;
  };
  const inferShape = (p: ObjectiveProjection): StaticShape => {
    switch (p.kind) {
      case "unavailable": throw new Error(p.reason);
      case "constant":
        if (p.type === "bv") return numShape({ bvWidths: [p.width] });
        if (p.type === "double") return numShape({ hasDouble: true });
        if (p.type === "decimal") return numShape({ hasDecimal: true });
        return numShape({ hasInt: true });
      case "root": return { declarations: new Set(), hasNumber: false, ...emptyNumericFlags(), hasRoot: true, isBool: false };
      case "empty": return { declarations: new Set(), hasNumber: false, ...emptyNumericFlags(), hasRoot: false, isBool: false };
      case "name": return { declarations: new Set(instantiable(p.uid)), hasNumber: false, ...emptyNumericFlags(), hasRoot: false, isBool: false };
      case "join": {
        const left = infer(p.left); requireSetOrNum(left);
        if (left.hasNumber && !left.hasRoot && !left.declarations.size) throw new Error("Numeric values cannot be used as a containment parent");
        return { declarations: new Set(instantiable(p.uid)), hasNumber: false, ...emptyNumericFlags(), hasRoot: false, isBool: false };
      }
      case "parent": {
        const arg = infer(p.argument); requireSetOrNum(arg);
        const declarations = new Set<string>(); let hasRoot = false;
        if ((arg.hasNumber || arg.hasRoot) && !arg.declarations.size) throw new Error("Parent navigation needs a concrete clafer instance");
        for (const uid of arg.declarations) {
          const parentUid = schema.declaration(uid).shape.parent;
          if (parentUid === null) hasRoot = true;
          else for (const pUid of instantiable(parentUid)) declarations.add(pUid);
        }
        return { declarations, hasNumber: false, ...emptyNumericFlags(), hasRoot, isBool: false };
      }
      case "reference": {
        const arg = infer(p.argument); requireSetOrNum(arg);
        const declarations = new Set<string>(); let hasNumber = false;
        const flags = emptyNumericFlags();
        if ((arg.hasNumber || arg.hasRoot) && !arg.declarations.size) throw new Error("A numeric reference needs a concrete clafer instance");
        for (const uid of arg.declarations) {
          const ref = schema.reference(uid);
          if (!ref) throw new Error("This reference has no supported exact numeric or object value");
          if (ref.primitive === null) {
            for (const target of ref.targets) for (const sub of instantiable(target)) declarations.add(sub);
          } else {
            hasNumber = true;
            addPrimitive(flags, ref.primitive, false);
          }
        }
        if (flags.bvWidths.size) resolveNumericKind(flags);
        return { declarations, hasNumber, ...flags, hasRoot: false, isBool: false };
      }
      case "cardinality": { requireSetOrNum(infer(p.argument)); return numShape({ hasInt: true }); }
      case "sum": { return kindToShape(resolveNumericKind(foldType(p.argument, false))); }
      case "product": { return kindToShape(resolveNumericKind(foldType(p.argument, true))); }
      case "negate": case "min": case "max": {
        const arg = infer(p.argument); requireNumeric(arg);
        return kindToShape(resolveNumericKind(arg));
      }
      case "union": case "difference": case "intersection": {
        const declarations = new Set<string>(); let hasNumber = false, hasRoot = false;
        const flags = emptyNumericFlags();
        for (const arg of p.arguments) {
          const shape = infer(arg); requireSetOrNum(shape);
          for (const uid of shape.declarations) declarations.add(uid);
          hasNumber ||= shape.hasNumber; hasRoot ||= shape.hasRoot;
          mergeFlags(flags, shape);
        }
        if (flags.bvWidths.size) resolveNumericKind(flags);
        return { declarations, hasNumber, ...flags, hasRoot, isBool: false };
      }
      case "add": case "subtract": {
        const flags = emptyNumericFlags();
        for (const arg of p.arguments) { const shape = infer(arg); requireNumeric(shape); mergeFlags(flags, shape); }
        return kindToShape(resolveNumericKind(flags));
      }
      case "multiply": case "divide": {
        const flags = emptyNumericFlags();
        for (const arg of p.arguments) {
          const shape = infer(arg); requireNumeric(shape);
          if (shape.hasDecimal) throw new Error("Fixed-point decimal multiplication and division depend on solver decimal scale; exact value unavailable");
          mergeFlags(flags, shape);
        }
        return kindToShape(resolveNumericKind(flags));
      }
      case "modulo": {
        const flags = emptyNumericFlags();
        for (const arg of p.arguments) {
          const shape = infer(arg); requireNumeric(shape);
          mergeFlags(flags, shape);
        }
        const kind = resolveNumericKind(flags);
        if (kind.type !== "int" && kind.type !== "bv") throw new Error("Remainder is only supported on exact integers and bitvectors");
        return kindToShape(kind);
      }
      case "conditional": {
        checkBool(p.condition);
        const a = infer(p.then), b = infer(p.otherwise);
        if (a.isBool !== b.isBool) throw new Error("Conditional branches must have compatible kinds");
        if (a.isBool) return boolShape();
        const declarations = new Set([...a.declarations, ...b.declarations]);
        const flags = emptyNumericFlags();
        mergeFlags(flags, a); mergeFlags(flags, b);
        if (flags.bvWidths.size) resolveNumericKind(flags);
        return { declarations, hasNumber: a.hasNumber || b.hasNumber, ...flags, hasRoot: a.hasRoot || b.hasRoot, isBool: false };
      }
      case "not": { checkBool(p.argument); return boolShape(); }
      case "quantify": { requireSetOrNum(infer(p.argument)); return boolShape(); }
      case "and": case "or": case "implies": case "iff": case "xor": {
        for (const arg of p.arguments) checkBool(arg);
        return boolShape();
      }
      case "eq": case "ne": case "in": case "not-in": {
        for (const arg of p.arguments) requireSetOrNum(infer(arg));
        return boolShape();
      }
      case "lt": case "le": case "gt": case "ge": {
        const flags = emptyNumericFlags();
        for (const arg of p.arguments) { const shape = infer(arg); requireNumeric(shape); mergeFlags(flags, shape); }
        resolveNumericKind(flags);
        return boolShape();
      }
    }
  };
  const top = infer(projection);
  requireNumeric(top);
  const topKind = resolveNumericKind(top);
  if (topKind.type === "double") {
    throw new Error("Double objectives are not supported natively; objectives must be integer, decimal, real or bitvector");
  }
  return shapes;
}

export function objectiveProjectionDiagnostic(projection: ObjectiveProjection | undefined, schema?: ResultSchema): string | null {
  if (!projection) return null;
  if (schema) {
    try { checkProjectionTypes(projection, schema); return null; }
    catch (error) { return error instanceof Error ? error.message : String(error); }
  }
  if (projection.kind === "unavailable") return projection.reason;
  if (projection.kind === "join") return objectiveProjectionDiagnostic(projection.left);
  if (projection.kind === "conditional") {
    return objectiveProjectionDiagnostic(projection.condition) ?? objectiveProjectionDiagnostic(projection.then) ?? objectiveProjectionDiagnostic(projection.otherwise);
  }
  if ("argument" in projection) return objectiveProjectionDiagnostic(projection.argument);
  if ("arguments" in projection) {
    for (const arg of projection.arguments) { const found = objectiveProjectionDiagnostic(arg); if (found) return found; }
  }
  return null;
}

function sameAtom(a: Atom, b: Atom): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "root") return true;
  if (a.kind === "object" && b.kind === "object") return a.node.id === b.node.id;
  if (a.kind === "number" && b.kind === "number") {
    if ((a.type === "bv") !== (b.type === "bv")) return false;
    if (a.type === "bv" && b.type === "bv" && a.width !== b.width) return false;
    return compareExact(a.exact, b.exact) === 0;
  }
  return false;
}

function distinct(values: readonly Atom[]): Atom[] {
  const result: Atom[] = [], objects = new Set<string>(); let root = false;
  const numbers: NumberAtom[] = [];
  for (const atom of values) {
    if (atom.kind === "object") { if (!objects.has(atom.node.id)) { objects.add(atom.node.id); result.push(atom); } }
    else if (atom.kind === "root") { if (!root) { result.push(atom); root = true; } }
    else numbers.push(atom);
  }
  numbers.sort((a, b) => compareExact(a.exact, b.exact));
  for (let i = 0; i < numbers.length; i++) if (i === 0 || !sameAtom(numbers[i]!, numbers[i - 1]!)) result.push(numbers[i]!);
  return result;
}

function gcd(a: bigint, b: bigint): bigint {
  a = a < 0n ? -a : a;
  b = b < 0n ? -b : b;
  while (b) { const next = a % b; a = b; b = next; }
  return a;
}

function fraction(value: ExactNumber): [bigint, bigint] {
  if (value.exponent < -10000n || value.exponent > 10000n) throw new Error("The exact objective calculation exceeds the supported decimal expansion; original values remain available");
  return value.exponent >= 0n ? [value.numerator * 10n ** value.exponent, value.denominator] : [value.numerator, value.denominator * 10n ** -value.exponent];
}

function makeRational(numerator: bigint, denominator: bigint, type: "int" | "decimal" | "real"): NumberAtom {
  if (denominator === 0n) throw new Error("Division by zero in objective expression");
  if (denominator < 0n) { numerator = -numerator; denominator = -denominator; }
  const common = gcd(numerator, denominator);
  numerator /= common; denominator /= common;
  const text = denominator === 1n ? numerator.toString() : `${numerator}/${denominator}`;
  return { kind: "number", type, exact: Object.freeze({ numerator, denominator, exponent: 0n }), text };
}

function makeBv(value: bigint, width: number): NumberAtom {
  const mask = (1n << BigInt(width)) - 1n;
  const wrapped = value & mask;
  const text = wrapped.toString();
  return { kind: "number", type: "bv", width, exact: decimal(text), text };
}

function bvValue(atom: NumberAtom, width: number): bigint {
  if (atom.type !== "bv" || atom.width !== width) throw new Error("Bitvector operands must have the same bit width");
  return atom.exact.numerator;
}

function makeDouble(value: number): NumberAtom {
  if (!Number.isFinite(value)) throw new Error("Non-finite binary64 value in objective expression");
  const normalized = Object.is(value, -0) ? 0 : value;
  const text = String(normalized);
  return { kind: "number", type: "double", exact: binary64(text), text };
}

function toDouble(atom: NumberAtom): number {
  if (atom.type === "bv") throw new Error("Cannot implicitly mix bitvector and non-bitvector numeric values");
  const value = Number(atom.text);
  if (!Number.isFinite(value)) throw new Error("Non-finite binary64 value in objective expression");
  return value;
}

function combineExactType(a: NumericType, b: NumericType): "int" | "decimal" | "real" {
  if (a === "real" || b === "real" || a === "double" || b === "double") return "real";
  if (a === "decimal" || b === "decimal") return "decimal";
  return "int";
}

function sum(values: readonly Atom[], deduplicate: boolean, targetKind?: ResolvedNumericKind): NumberAtom {
  const terms = deduplicate ? distinct(values) : values;
  if (terms.some(v => v.kind !== "number")) throw new Error("This objective does not provide numeric values");
  const numbers = terms as readonly NumberAtom[];
  if (targetKind?.type === "bv") {
    let acc = 0n;
    for (const n of numbers) acc += bvValue(n, targetKind.width);
    return makeBv(acc, targetKind.width);
  }
  if (targetKind?.type === "double") {
    if (!numbers.length) return makeDouble(0);
    let acc = toDouble(numbers[0]!);
    for (const n of numbers.slice(1)) {
      acc += toDouble(n);
      if (!Number.isFinite(acc)) throw new Error("Non-finite binary64 value in objective expression");
    }
    return makeDouble(acc);
  }
  if (!numbers.length) return zero;
  if (numbers.length === 1) return numbers[0]!;
  let numerator = 0n, denominator = 1n, type: "int" | "decimal" | "real" = "int";
  for (const n of numbers) {
    type = combineExactType(type, n.type);
    const [a, b] = fraction(n.exact);
    numerator = numerator * b + a * denominator; denominator *= b;
    const common = gcd(numerator, denominator); numerator /= common; denominator /= common;
  }
  return makeRational(numerator, denominator, type);
}

function multiplyAtoms(values: readonly Atom[], targetKind: ResolvedNumericKind): NumberAtom {
  if (values.some(v => v.kind !== "number")) throw new Error("This objective does not provide numeric values");
  const numbers = values as readonly NumberAtom[];
  if (targetKind.type === "bv") {
    let acc = 1n;
    const mask = (1n << BigInt(targetKind.width)) - 1n;
    for (const n of numbers) acc = (acc * bvValue(n, targetKind.width)) & mask;
    return makeBv(acc, targetKind.width);
  }
  if (targetKind.type === "double") {
    let acc = 1;
    for (const n of numbers) {
      acc *= toDouble(n);
      if (!Number.isFinite(acc)) throw new Error("Non-finite binary64 value in objective expression");
    }
    return makeDouble(acc);
  }
  if (!numbers.length) return one;
  if (numbers.some(n => n.type === "decimal")) {
    throw new Error("Fixed-point decimal multiplication and division depend on solver decimal scale; exact value unavailable");
  }
  if (numbers.length === 1) return numbers[0]!;
  let numerator = 1n, denominator = 1n, type: "int" | "decimal" | "real" = "int";
  for (const n of numbers) {
    type = combineExactType(type, n.type);
    const [a, b] = fraction(n.exact);
    numerator *= a; denominator *= b;
    const common = gcd(numerator, denominator); numerator /= common; denominator /= common;
  }
  return makeRational(numerator, denominator, type);
}

function negateAtom(n: NumberAtom, targetKind: ResolvedNumericKind): NumberAtom {
  if (targetKind.type === "bv") return makeBv(-bvValue(n, targetKind.width), targetKind.width);
  if (targetKind.type === "double") return makeDouble(-toDouble(n));
  const [a, b] = fraction(n.exact);
  return makeRational(-a, b, combineExactType(n.type, targetKind.type));
}

function subtractAtoms(left: NumberAtom, right: NumberAtom, targetKind: ResolvedNumericKind): NumberAtom {
  if (targetKind.type === "bv") return makeBv(bvValue(left, targetKind.width) - bvValue(right, targetKind.width), targetKind.width);
  if (targetKind.type === "double") return makeDouble(toDouble(left) - toDouble(right));
  const [a, b] = fraction(left.exact), [c, d] = fraction(right.exact);
  return makeRational(a * d - c * b, b * d, combineExactType(combineExactType(left.type, right.type), targetKind.type));
}

function divideAtoms(left: NumberAtom, right: NumberAtom, targetKind: ResolvedNumericKind): NumberAtom {
  if (targetKind.type === "bv") {
    const divisor = bvValue(right, targetKind.width);
    if (divisor === 0n) throw new Error("Division by zero in objective expression");
    return makeBv(bvValue(left, targetKind.width) / divisor, targetKind.width);
  }
  if (targetKind.type === "double") {
    const divisor = toDouble(right);
    if (divisor === 0) throw new Error("Division by zero in objective expression");
    return makeDouble(toDouble(left) / divisor);
  }
  if (left.type === "decimal" || right.type === "decimal") {
    throw new Error("Fixed-point decimal multiplication and division depend on solver decimal scale; exact value unavailable");
  }
  const [a, b] = fraction(left.exact), [c, d] = fraction(right.exact);
  if (c === 0n) throw new Error("Division by zero in objective expression");
  const type = combineExactType(combineExactType(left.type, right.type), targetKind.type);
  if (type === "int") return makeRational(a / c, 1n, "int");
  return makeRational(a * d, b * c, "real");
}

function moduloAtoms(left: NumberAtom, right: NumberAtom, targetKind: ResolvedNumericKind): NumberAtom {
  if (targetKind.type === "bv") {
    const divisor = bvValue(right, targetKind.width);
    if (divisor === 0n) throw new Error("Modulo by zero in objective expression");
    return makeBv(bvValue(left, targetKind.width) % divisor, targetKind.width);
  }
  if (left.type !== "int" || right.type !== "int") throw new Error("Remainder is only supported on exact integers and bitvectors");
  const [a] = fraction(left.exact), [c] = fraction(right.exact);
  if (c === 0n) throw new Error("Modulo by zero in objective expression");
  return makeRational(a % c, 1n, "int");
}

// [impl->req~objective-values~1]
export function objectiveValue(dataset: ResultDataset, variant: ResultVariant, objective: ObjectiveDeclaration): ObjectiveValue {
  try {
    if (dataset.variant(variant.id) !== variant) throw new Error("Objective input belongs to another captured dataset");
    if (variant.record.kind !== "instance") throw new Error("Static objective values cannot be inferred from a trace");
    if (!objective.projection) throw new Error("This captured model has no objective-value projection");
    const state = variant.states[0]!, schema = dataset.schema;
    const shapes = checkProjectionTypes(objective.projection, schema);
    const kindOf = (p: ObjectiveProjection): ResolvedNumericKind => resolveNumericKind(shapes.get(p)!);
    const commonKind = (operands: readonly ObjectiveProjection[]): ResolvedNumericKind => {
      const types = operands.map(p => shapes.get(p)!);
      return resolveNumericKind({
        hasInt: types.some(s => s.hasInt), hasDecimal: types.some(s => s.hasDecimal),
        hasReal: types.some(s => s.hasReal), hasDouble: types.some(s => s.hasDouble),
        bvWidths: new Set(types.flatMap(s => [...s.bvWidths])),
      });
    };
    // Numeric kind belongs to the captured expression, including absent values and
    // unchosen branches. Runtime atoms alone can lose real or binary64 promotion at deduplication.
    const convert = (atom: NumberAtom, target: ResolvedNumericKind): NumberAtom => {
      if (target.type === "bv") {
        if (atom.type !== "bv" || atom.width !== target.width) throw new Error("Bitvector operands must have the same bit width");
        return atom;
      }
      if (target.type === "double") {
        return atom.type === "double" ? atom : makeDouble(toDouble(atom));
      }
      if (target.type === "real") {
        if (atom.type === "real") return atom;
        if (atom.type === "double") {
          const [num, den] = fraction(atom.exact);
          return makeRational(num, den, "real");
        }
        return { ...atom, type: "real" };
      }
      if (target.type === "decimal" && atom.type === "int") return { ...atom, type: "decimal" };
      return atom;
    };
    const promote = (p: ObjectiveProjection, atom: NumberAtom): NumberAtom => convert(atom, kindOf(p));
    // Native set operations convert both operands before equality or membership,
    // including when conversion merges distinct integers into one binary64 value.
    const commonSets = (operands: readonly ObjectiveProjection[]): Atom[][] => {
      const target = commonKind(operands);
      return operands.map(p => distinct(evaluate(p).map(atom => atom.kind === "number" ? convert(atom, target) : atom)));
    };
    const matches = (node: ResultNode, uid: string) => schema.lineage(node.declarationUid).some(d => d.uid === uid);
    const reference = (atoms: readonly Atom[]): Atom[] => atoms.map(atom => {
      if (atom.kind !== "object") throw new Error("A numeric reference needs a concrete clafer instance");
      const value = atom.node.value;
      if (value.kind === "reference") {
        const node = state.node(value.target); if (!node) throw new Error("Reference target unavailable"); return { kind: "object", node };
      }
      if (value.kind === "number") return { kind: "number", type: value.type, exact: value.exact, text: value.text };
      if (value.kind === "bitvector") return { kind: "number", type: "bv", width: value.width, exact: decimal(value.unsigned), text: value.unsigned };
      if (value.kind === "double-special") throw new Error("Non-finite binary64 value in objective expression");
      throw new Error(value.kind === "unavailable" ? "A referenced value is unavailable in this record" : "This reference has no supported exact numeric or object value");
    });
    const scalar = (p: ObjectiveProjection): NumberAtom => {
      const target = kindOf(p);
      const values = distinct(evaluate(p));
      if (target.type === "bv") {
        if (!values.length) throw new Error("A referenced bitvector value is unavailable in this record");
        if (values.length > 1) throw new Error("Multiple bitvector values require sum, min or max");
        const only = values[0]!;
        if (only.kind !== "number" || only.type !== "bv" || only.width !== target.width) {
          throw new Error("This objective does not provide bitvector values of the expected width");
        }
        return only;
      }
      if (target.type === "double") {
        if (!values.length) throw new Error("A referenced binary64 value is unavailable in this record");
        if (values.length > 1) throw new Error("Multiple binary64 values require sum, min or max");
        const only = values[0]!;
        if (only.kind !== "number") throw new Error("This objective does not provide numeric values");
        return promote(p, only);
      }
      return promote(p, sum(values, false, target));
    };
    const truth = (p: ObjectiveProjection): boolean => {
      switch (p.kind) {
        case "not": return !truth(p.argument);
        case "quantify": {
          const count = distinct(evaluate(p.argument)).length;
          return p.quantifier === "some" ? count > 0 : p.quantifier === "no" ? count === 0 : p.quantifier === "lone" ? count <= 1 : count === 1;
        }
        case "and": return p.arguments.every(truth);
        case "or": return p.arguments.some(truth);
        case "implies": return !truth(p.arguments[0]!) || truth(p.arguments[1]!);
        case "iff": return truth(p.arguments[0]!) === truth(p.arguments[1]!);
        case "xor": return truth(p.arguments[0]!) !== truth(p.arguments[1]!);
        case "eq": case "ne": case "in": case "not-in": {
          const [left, right] = commonSets(p.arguments) as [Atom[], Atom[]];
          const included = (a: readonly Atom[], b: readonly Atom[]) => a.every(x => b.some(y => sameAtom(x, y)));
          if (p.kind === "in") return included(left, right);
          if (p.kind === "not-in") return !included(left, right);
          const equal = left.length === right.length && included(left, right);
          return p.kind === "eq" ? equal : !equal;
        }
        case "lt": case "le": case "gt": case "ge": {
          const a = scalar(p.arguments[0]!), b = scalar(p.arguments[1]!);
          const common = commonKind(p.arguments);
          if (common.type === "double") {
            const x = toDouble(a), y = toDouble(b);
            return p.kind === "lt" ? x < y : p.kind === "le" ? x <= y : p.kind === "gt" ? x > y : x >= y;
          }
          const cmp = compareExact(a.exact, b.exact);
          return p.kind === "lt" ? cmp < 0 : p.kind === "le" ? cmp <= 0 : p.kind === "gt" ? cmp > 0 : cmp >= 0;
        }
        case "conditional": return truth(p.condition) ? truth(p.then) : truth(p.otherwise);
        default: {
          if (BOOL_KINDS.has(p.kind)) throw new Error("Unsupported condition operator");
          return distinct(evaluate(p)).length > 0;
        }
      }
    };
    const fold = (p: ObjectiveProjection, isProduct: boolean, targetKind: ResolvedNumericKind): NumberAtom => {
      if (p.kind === "union") {
        const parts = p.arguments.map(arg => fold(arg, isProduct, targetKind));
        return isProduct ? multiplyAtoms(parts, targetKind) : sum(parts, false, targetKind);
      }
      if (p.kind === "conditional") return fold(truth(p.condition) ? p.then : p.otherwise, isProduct, targetKind);
      const values = reference(distinct(evaluate(p)));
      return isProduct ? multiplyAtoms(values, targetKind) : sum(values, false, targetKind);
    };
    const evaluate = (p: ObjectiveProjection): Atom[] => evaluateRaw(p).map(atom => atom.kind === "number" ? promote(p, atom) : atom);
    const evaluateRaw = (p: ObjectiveProjection): Atom[] => {
      switch (p.kind) {
        case "unavailable": throw new Error(p.reason);
        case "constant": {
          if (p.type === "bv") return [makeBv(BigInt(p.text), p.width)];
          if (p.type === "double") { const text = normalizeDecimal(p.text); return [{ kind: "number", type: "double", text, exact: binary64(text) }]; }
          const text = p.type === "decimal" ? normalizeDecimal(p.text) : p.text;
          return [{ kind: "number", type: p.type, text, exact: decimal(text) }];
        }
        case "root": return [{ kind: "root" }];
        case "empty": return [];
        case "name": return state.nodes.filter(n => matches(n, p.uid)).map(node => ({ kind: "object", node }));
        case "join": {
          const left = evaluate(p.left); if (left.some(a => a.kind === "number")) throw new Error("Numeric values cannot be used as a containment parent");
          const ids = new Set(left.filter((a): a is Extract<Atom, { kind: "object" }> => a.kind === "object").map(a => a.node.id));
          const root = left.some(a => a.kind === "root");
          return state.nodes.filter(n => (n.parent === null ? root : ids.has(n.parent)) && matches(n, p.uid)).map(node => ({ kind: "object", node }));
        }
        case "reference": return distinct(reference(evaluate(p.argument)));
        case "parent": return distinct(evaluate(p.argument).map(a => {
          if (a.kind !== "object") throw new Error("Parent navigation needs a concrete clafer instance");
          return a.node.parent === null ? { kind: "root" as const } : { kind: "object" as const, node: state.node(a.node.parent)! };
        }));
        case "cardinality": { const text = String(distinct(evaluate(p.argument)).length); return [{ kind: "number", type: "int", text, exact: decimal(text) }]; }
        case "sum": return [fold(p.argument, false, kindOf(p))];
        case "product": return [fold(p.argument, true, kindOf(p))];
        case "negate": return [negateAtom(scalar(p.argument), kindOf(p))];
        case "min": case "max": {
          const values = distinct(evaluate(p.argument));
          if (values.some(v => v.kind !== "number")) throw new Error("This objective does not provide numeric values");
          const numbers = values as readonly NumberAtom[];
          if (!numbers.length) return [];
          let best = numbers[0]!;
          for (const n of numbers.slice(1)) {
            const cmp = compareExact(n.exact, best.exact);
            if (p.kind === "min" ? cmp < 0 : cmp > 0) best = n;
          }
          return [best];
        }
        case "union": return distinct(commonSets(p.arguments).flat());
        case "difference": {
          const [left, right] = commonSets(p.arguments) as [Atom[], Atom[]];
          return left.filter(x => !right.some(y => sameAtom(x, y)));
        }
        case "intersection": {
          const [left, right] = commonSets(p.arguments) as [Atom[], Atom[]];
          return left.filter(x => right.some(y => sameAtom(x, y)));
        }
        case "add": return [sum(p.arguments.map(scalar), false, kindOf(p))];
        case "subtract": {
          const target = kindOf(p), parts = p.arguments.map(scalar);
          return [parts.slice(1).reduce((acc, next) => subtractAtoms(acc, next, target), parts[0]!)];
        }
        case "multiply": return [multiplyAtoms(p.arguments.map(scalar), kindOf(p))];
        case "divide": {
          const target = kindOf(p), parts = p.arguments.map(scalar);
          return [parts.slice(1).reduce((acc, next) => divideAtoms(acc, next, target), parts[0]!)];
        }
        case "modulo": return [moduloAtoms(scalar(p.arguments[0]!), scalar(p.arguments[1]!), kindOf(p))];
        case "conditional": return evaluate(truth(p.condition) ? p.then : p.otherwise);
        default: throw new Error("This objective does not provide numeric values");
      }
    };
    return scalar(objective.projection);
  } catch (error) { return { kind: "unavailable", reason: error instanceof Error ? error.message : String(error) }; }
}
