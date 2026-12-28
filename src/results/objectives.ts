import type { ObjectiveDeclaration, ObjectiveProjection } from "../sessions/contract.ts";
import { compareExact, decimal } from "./exact.ts";
import type { ExactNumber } from "./exact.ts";
import type { ResultDataset, ResultNode, ResultVariant } from "./store.ts";
import type { ResultSchema } from "./schema.ts";

type NumericType = "int" | "decimal" | "real";
interface NumberAtom { readonly kind: "number"; readonly type: NumericType; readonly exact: ExactNumber; readonly text: string }
type Atom = NumberAtom | { readonly kind: "object"; readonly node: ResultNode } | { readonly kind: "root" };
export type ObjectiveValue = NumberAtom | { readonly kind: "unavailable"; readonly reason: string };

const zero: NumberAtom = Object.freeze({ kind: "number", type: "int", exact: decimal("0"), text: "0" });
const one: NumberAtom = Object.freeze({ kind: "number", type: "int", exact: decimal("1"), text: "1" });
const exactPrimitive = (primitive: string | null): boolean => primitive === "int" || primitive === "integer" || primitive === "decimal" || primitive === "real";
const UNARY_KINDS = new Set(["reference", "parent", "cardinality", "sum", "product", "negate", "min", "max", "not"]);
const NARY_KINDS = new Set(["union", "add", "subtract", "multiply", "divide", "and", "or"]);
const BINARY_KINDS = new Set(["difference", "intersection", "modulo", "implies", "iff", "xor", "eq", "ne", "in", "not-in", "lt", "le", "gt", "ge"]);
const BOOL_KINDS = new Set(["not", "quantify", "and", "or", "implies", "iff", "xor", "eq", "ne", "in", "not-in", "lt", "le", "gt", "ge"]);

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
  readonly hasDecimal: boolean;
  readonly hasReal: boolean;
  readonly hasRoot: boolean;
  readonly isBool: boolean;
}
const numShape = (hasDecimal = false, hasReal = false): StaticShape => ({ declarations: new Set(), hasNumber: true, hasDecimal, hasReal, hasRoot: false, isBool: false });
const boolShape = (): StaticShape => ({ declarations: new Set(), hasNumber: false, hasDecimal: false, hasReal: false, hasRoot: false, isBool: true });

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
  const foldType = (p: ObjectiveProjection, isProduct: boolean): { hasDecimal: boolean; hasReal: boolean } => {
    if (p.kind === "union") {
      let hasDecimal = false, hasReal = false;
      for (const arg of p.arguments) {
        const sub = foldType(arg, isProduct);
        hasDecimal ||= sub.hasDecimal; hasReal ||= sub.hasReal;
      }
      return { hasDecimal, hasReal };
    }
    if (p.kind === "conditional") {
      checkBool(p.condition);
      const a = foldType(p.then, isProduct), b = foldType(p.otherwise, isProduct);
      return { hasDecimal: a.hasDecimal || b.hasDecimal, hasReal: a.hasReal || b.hasReal };
    }
    const arg = infer(p);
    requireSetOrNum(arg);
    if ((arg.hasNumber || arg.hasRoot) && !arg.declarations.size) throw new Error("A numeric reference needs a concrete clafer instance");
    let hasDecimal = false, hasReal = false;
    for (const uid of arg.declarations) {
      const ref = schema.reference(uid);
      if (!ref || !exactPrimitive(ref.primitive)) throw new Error("This reference has no supported exact numeric or object value");
      if (ref.primitive === "decimal") {
        if (isProduct) throw new Error("Fixed-point decimal product depends on solver decimal scale; exact value unavailable");
        hasDecimal = true;
      }
      if (ref.primitive === "real") hasReal = true;
    }
    return { hasDecimal, hasReal };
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
      case "constant": return numShape(p.type === "decimal", false);
      case "root": return { declarations: new Set(), hasNumber: false, hasDecimal: false, hasReal: false, hasRoot: true, isBool: false };
      case "empty": return { declarations: new Set(), hasNumber: false, hasDecimal: false, hasReal: false, hasRoot: false, isBool: false };
      case "name": return { declarations: new Set(instantiable(p.uid)), hasNumber: false, hasDecimal: false, hasReal: false, hasRoot: false, isBool: false };
      case "join": {
        const left = infer(p.left); requireSetOrNum(left);
        if (left.hasNumber && !left.hasRoot && !left.declarations.size) throw new Error("Numeric values cannot be used as a containment parent");
        return { declarations: new Set(instantiable(p.uid)), hasNumber: false, hasDecimal: false, hasReal: false, hasRoot: false, isBool: false };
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
        return { declarations, hasNumber: false, hasDecimal: false, hasReal: false, hasRoot, isBool: false };
      }
      case "reference": {
        const arg = infer(p.argument); requireSetOrNum(arg);
        const declarations = new Set<string>(); let hasNumber = false, hasDecimal = false, hasReal = false;
        if ((arg.hasNumber || arg.hasRoot) && !arg.declarations.size) throw new Error("A numeric reference needs a concrete clafer instance");
        for (const uid of arg.declarations) {
          const ref = schema.reference(uid);
          if (!ref) throw new Error("This reference has no supported exact numeric or object value");
          if (ref.primitive === null) {
            for (const target of ref.targets) for (const sub of instantiable(target)) declarations.add(sub);
          } else if (exactPrimitive(ref.primitive)) {
            hasNumber = true;
            if (ref.primitive === "decimal") hasDecimal = true;
            if (ref.primitive === "real") hasReal = true;
          } else throw new Error("This reference has no supported exact numeric or object value");
        }
        return { declarations, hasNumber, hasDecimal, hasReal, hasRoot: false, isBool: false };
      }
      case "cardinality": { requireSetOrNum(infer(p.argument)); return numShape(); }
      case "sum": { const t = foldType(p.argument, false); return numShape(t.hasDecimal, t.hasReal); }
      case "product": { const t = foldType(p.argument, true); return numShape(t.hasDecimal, t.hasReal); }
      case "negate": case "min": case "max": {
        const arg = infer(p.argument); requireNumeric(arg);
        return numShape(arg.hasDecimal, arg.hasReal);
      }
      case "union": case "difference": case "intersection": {
        const declarations = new Set<string>(); let hasNumber = false, hasDecimal = false, hasReal = false, hasRoot = false;
        for (const arg of p.arguments) {
          const shape = infer(arg); requireSetOrNum(shape);
          for (const uid of shape.declarations) declarations.add(uid);
          hasNumber ||= shape.hasNumber; hasDecimal ||= shape.hasDecimal; hasReal ||= shape.hasReal; hasRoot ||= shape.hasRoot;
        }
        return { declarations, hasNumber, hasDecimal, hasReal, hasRoot, isBool: false };
      }
      case "add": case "subtract": {
        let hasDecimal = false, hasReal = false;
        for (const arg of p.arguments) { const shape = infer(arg); requireNumeric(shape); hasDecimal ||= shape.hasDecimal; hasReal ||= shape.hasReal; }
        return numShape(hasDecimal, hasReal);
      }
      case "multiply": case "divide": {
        let hasReal = false;
        for (const arg of p.arguments) {
          const shape = infer(arg); requireNumeric(shape);
          if (shape.hasDecimal) throw new Error("Fixed-point decimal multiplication and division depend on solver decimal scale; exact value unavailable");
          hasReal ||= shape.hasReal;
        }
        return numShape(false, hasReal);
      }
      case "modulo": {
        for (const arg of p.arguments) {
          const shape = infer(arg); requireNumeric(shape);
          if (shape.hasDecimal || shape.hasReal) throw new Error("Remainder is only supported on exact integers");
        }
        return numShape(false, false);
      }
      case "conditional": {
        checkBool(p.condition);
        const a = infer(p.then), b = infer(p.otherwise);
        if (a.isBool !== b.isBool) throw new Error("Conditional branches must have compatible kinds");
        if (a.isBool) return boolShape();
        const declarations = new Set([...a.declarations, ...b.declarations]);
        return { declarations, hasNumber: a.hasNumber || b.hasNumber, hasDecimal: a.hasDecimal || b.hasDecimal, hasReal: a.hasReal || b.hasReal, hasRoot: a.hasRoot || b.hasRoot, isBool: false };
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
        for (const arg of p.arguments) requireNumeric(infer(arg));
        return boolShape();
      }
    }
  };
  const top = infer(projection);
  requireNumeric(top);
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
  if (a.kind === "number" && b.kind === "number") return compareExact(a.exact, b.exact) === 0;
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
  for (let i = 0; i < numbers.length; i++) if (i === 0 || compareExact(numbers[i]!.exact, numbers[i - 1]!.exact) !== 0) result.push(numbers[i]!);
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

function makeRational(numerator: bigint, denominator: bigint, type: NumericType): NumberAtom {
  if (denominator === 0n) throw new Error("Division by zero in objective expression");
  if (denominator < 0n) { numerator = -numerator; denominator = -denominator; }
  const common = gcd(numerator, denominator);
  numerator /= common; denominator /= common;
  const text = denominator === 1n ? numerator.toString() : `${numerator}/${denominator}`;
  return { kind: "number", type, exact: Object.freeze({ numerator, denominator, exponent: 0n }), text };
}

function combineType(a: NumericType, b: NumericType): NumericType {
  if (a === "real" || b === "real") return "real";
  if (a === "decimal" || b === "decimal") return "decimal";
  return "int";
}

function sum(values: readonly Atom[], deduplicate: boolean): NumberAtom {
  const terms = deduplicate ? distinct(values) : values;
  if (terms.some(v => v.kind !== "number")) throw new Error("This objective does not provide numeric values");
  const numbers = terms as readonly NumberAtom[];
  if (!numbers.length) return zero;
  if (numbers.length === 1) return numbers[0]!;
  let numerator = 0n, denominator = 1n, type: NumericType = "int";
  for (const n of numbers) {
    type = combineType(type, n.type);
    const [a, b] = fraction(n.exact);
    numerator = numerator * b + a * denominator; denominator *= b;
    const common = gcd(numerator, denominator); numerator /= common; denominator /= common;
  }
  return makeRational(numerator, denominator, type);
}

function multiplyAtoms(values: readonly Atom[]): NumberAtom {
  if (values.some(v => v.kind !== "number")) throw new Error("This objective does not provide numeric values");
  const numbers = values as readonly NumberAtom[];
  if (!numbers.length) return one;
  if (numbers.some(n => n.type === "decimal")) {
    throw new Error("Fixed-point decimal multiplication and division depend on solver decimal scale; exact value unavailable");
  }
  if (numbers.length === 1) return numbers[0]!;
  let numerator = 1n, denominator = 1n, type: NumericType = "int";
  for (const n of numbers) {
    type = combineType(type, n.type);
    const [a, b] = fraction(n.exact);
    numerator *= a; denominator *= b;
    const common = gcd(numerator, denominator); numerator /= common; denominator /= common;
  }
  return makeRational(numerator, denominator, type);
}

function negateAtom(n: NumberAtom): NumberAtom {
  const [a, b] = fraction(n.exact);
  return makeRational(-a, b, n.type);
}

function subtractAtoms(left: NumberAtom, right: NumberAtom): NumberAtom {
  const [a, b] = fraction(left.exact), [c, d] = fraction(right.exact);
  return makeRational(a * d - c * b, b * d, combineType(left.type, right.type));
}

function divideAtoms(left: NumberAtom, right: NumberAtom): NumberAtom {
  if (left.type === "decimal" || right.type === "decimal") {
    throw new Error("Fixed-point decimal multiplication and division depend on solver decimal scale; exact value unavailable");
  }
  const [a, b] = fraction(left.exact), [c, d] = fraction(right.exact);
  if (c === 0n) throw new Error("Division by zero in objective expression");
  const type = combineType(left.type, right.type);
  if (type === "int") return makeRational(a / c, 1n, "int");
  return makeRational(a * d, b * c, "real");
}

function moduloAtoms(left: NumberAtom, right: NumberAtom): NumberAtom {
  if (left.type !== "int" || right.type !== "int") throw new Error("Remainder is only supported on exact integers");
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
    // Numeric kind belongs to the captured expression, including absent values and
    // unchosen branches. Runtime atoms alone can lose real promotion at deduplication.
    const promote = (p: ObjectiveProjection, atom: NumberAtom): NumberAtom => {
      const shape = shapes.get(p)!;
      const type = combineType(atom.type, shape.hasReal ? "real" : shape.hasDecimal ? "decimal" : "int");
      return type === atom.type ? atom : { ...atom, type };
    };
    const matches = (node: ResultNode, uid: string) => schema.lineage(node.declarationUid).some(d => d.uid === uid);
    const reference = (atoms: readonly Atom[]): Atom[] => atoms.map(atom => {
      if (atom.kind !== "object") throw new Error("A numeric reference needs a concrete clafer instance");
      const value = atom.node.value;
      if (value.kind === "reference") {
        const node = state.node(value.target); if (!node) throw new Error("Reference target unavailable"); return { kind: "object", node };
      }
      if (value.kind === "number" && value.type !== "double") return { kind: "number", type: value.type, exact: value.exact, text: value.text };
      throw new Error(value.kind === "unavailable" ? "A referenced value is unavailable in this record" : "This reference has no supported exact numeric or object value");
    });
    const scalar = (p: ObjectiveProjection): NumberAtom => promote(p, sum(evaluate(p), true));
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
          const left = distinct(evaluate(p.arguments[0]!)), right = distinct(evaluate(p.arguments[1]!));
          const included = (a: readonly Atom[], b: readonly Atom[]) => a.every(x => b.some(y => sameAtom(x, y)));
          if (p.kind === "in") return included(left, right);
          if (p.kind === "not-in") return !included(left, right);
          const equal = left.length === right.length && included(left, right);
          return p.kind === "eq" ? equal : !equal;
        }
        case "lt": case "le": case "gt": case "ge": {
          const cmp = compareExact(scalar(p.arguments[0]!).exact, scalar(p.arguments[1]!).exact);
          return p.kind === "lt" ? cmp < 0 : p.kind === "le" ? cmp <= 0 : p.kind === "gt" ? cmp > 0 : cmp >= 0;
        }
        case "conditional": return truth(p.condition) ? truth(p.then) : truth(p.otherwise);
        default: {
          if (BOOL_KINDS.has(p.kind)) throw new Error("Unsupported condition operator");
          return distinct(evaluate(p)).length > 0;
        }
      }
    };
    const fold = (p: ObjectiveProjection, isProduct: boolean): NumberAtom => {
      if (p.kind === "union") {
        const parts = p.arguments.map(arg => fold(arg, isProduct));
        return isProduct ? multiplyAtoms(parts) : sum(parts, false);
      }
      if (p.kind === "conditional") return fold(truth(p.condition) ? p.then : p.otherwise, isProduct);
      const values = reference(distinct(evaluate(p)));
      return isProduct ? multiplyAtoms(values) : sum(values, false);
    };
    const evaluate = (p: ObjectiveProjection): Atom[] => evaluateRaw(p).map(atom => atom.kind === "number" ? promote(p, atom) : atom);
    const evaluateRaw = (p: ObjectiveProjection): Atom[] => {
      switch (p.kind) {
        case "unavailable": throw new Error(p.reason);
        case "constant": { const text = p.type === "decimal" ? normalizeDecimal(p.text) : p.text; return [{ kind: "number", type: p.type, text, exact: decimal(text) }]; }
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
        case "sum": return [fold(p.argument, false)];
        case "product": return [fold(p.argument, true)];
        case "negate": return [negateAtom(scalar(p.argument))];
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
        case "union": return distinct(p.arguments.flatMap(evaluate));
        case "difference": {
          const left = distinct(evaluate(p.arguments[0]!)), right = distinct(evaluate(p.arguments[1]!));
          return left.filter(x => !right.some(y => sameAtom(x, y)));
        }
        case "intersection": {
          const left = distinct(evaluate(p.arguments[0]!)), right = distinct(evaluate(p.arguments[1]!));
          return left.filter(x => right.some(y => sameAtom(x, y)));
        }
        case "add": return [sum(p.arguments.map(scalar), false)];
        case "subtract": {
          const parts = p.arguments.map(scalar);
          return [parts.slice(1).reduce((acc, next) => subtractAtoms(acc, next), parts[0]!)];
        }
        case "multiply": return [multiplyAtoms(p.arguments.map(scalar))];
        case "divide": {
          const parts = p.arguments.map(scalar);
          return [parts.slice(1).reduce((acc, next) => divideAtoms(acc, next), parts[0]!)];
        }
        case "modulo": return [moduloAtoms(scalar(p.arguments[0]!), scalar(p.arguments[1]!))];
        case "conditional": return evaluate(truth(p.condition) ? p.then : p.otherwise);
        default: throw new Error("This objective does not provide numeric values");
      }
    };
    return scalar(objective.projection);
  } catch (error) { return { kind: "unavailable", reason: error instanceof Error ? error.message : String(error) }; }
}
