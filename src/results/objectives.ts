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

// [impl->req~objective-values~1]
export function objectiveProjection(value: unknown, schema: ResultSchema, depth = 0): ObjectiveProjection {
  if (!value || typeof value !== "object" || depth > 512) throw new Error("Invalid objective projection");
  const p = value as Record<string, unknown>;
  const child = (v: unknown) => objectiveProjection(v, schema, depth + 1);
  const uid = () => { if (typeof p.uid !== "string") throw new Error("Invalid objective declaration"); schema.declaration(p.uid); return p.uid; };
  switch (p.kind) {
    case "root": case "empty": return Object.freeze({ kind: p.kind });
    case "constant":
      if ((p.type !== "int" && p.type !== "decimal") || typeof p.text !== "string" || (p.type === "int" && !/^-?\d+$/u.test(p.text))) throw new Error("Invalid objective constant");
      decimal(p.text); return Object.freeze({ kind: p.kind, type: p.type, text: p.text });
    case "name": return Object.freeze({ kind: p.kind, uid: uid() });
    case "join": return Object.freeze({ kind: p.kind, left: child(p.left), uid: uid() });
    case "reference": case "parent": case "cardinality": case "sum": return Object.freeze({ kind: p.kind, argument: child(p.argument) });
    case "union": case "add":
      if (!Array.isArray(p.arguments) || p.arguments.length < 2) throw new Error("Invalid objective operand list");
      return Object.freeze({ kind: p.kind, arguments: Object.freeze(p.arguments.map(child)) });
    case "unavailable":
      if (typeof p.reason !== "string" || !p.reason) throw new Error("Invalid objective-value diagnostic");
      return Object.freeze({ kind: p.kind, reason: p.reason });
    default: throw new Error("Unknown objective projection");
  }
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
function gcd(a: bigint, b: bigint): bigint { a = a < 0n ? -a : a; while (b) { const next = a % b; a = b; b = next; } return a; }
function fraction(value: ExactNumber): [bigint, bigint] {
  if (value.exponent < -10000n || value.exponent > 10000n) throw new Error("The exact objective sum exceeds the supported decimal expansion; original values remain available");
  return value.exponent >= 0n ? [value.numerator * 10n ** value.exponent, value.denominator] : [value.numerator, value.denominator * 10n ** -value.exponent];
}
function sum(values: readonly Atom[], deduplicate: boolean): NumberAtom {
  const terms = deduplicate ? distinct(values) : values;
  if (terms.some(v => v.kind !== "number")) throw new Error("This objective does not provide numeric values");
  const numbers = terms as readonly NumberAtom[];
  if (!numbers.length) return zero;
  if (numbers.length === 1) return numbers[0]!;
  let numerator = 0n, denominator = 1n, type: NumericType = "int";
  for (const n of numbers) {
    if (n.type === "real" || (n.type === "decimal" && type === "int")) type = n.type;
    const [a, b] = fraction(n.exact); numerator = numerator * b + a * denominator; denominator *= b;
    const common = gcd(numerator, denominator); numerator /= common; denominator /= common;
  }
  const text = denominator === 1n ? numerator.toString() : `${numerator}/${denominator}`;
  return { kind: "number", type, exact: Object.freeze({ numerator, denominator, exponent: 0n }), text };
}
// [impl->req~objective-values~1]
export function objectiveValue(dataset: ResultDataset, variant: ResultVariant, objective: ObjectiveDeclaration): ObjectiveValue {
  try {
    if (dataset.variant(variant.id) !== variant) throw new Error("Objective input belongs to another captured dataset");
    if (variant.record.kind !== "instance") throw new Error("Static objective values cannot be inferred from a trace");
    if (!objective.projection) throw new Error("This captured model has no objective-value projection");
    const state = variant.states[0]!, schema = dataset.schema;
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
    const fold = (p: ObjectiveProjection): NumberAtom => p.kind === "union"
      ? sum(p.arguments.map(fold), false) : sum(reference(distinct(evaluate(p))), false);
    const evaluate = (p: ObjectiveProjection): Atom[] => {
      switch (p.kind) {
        case "unavailable": throw new Error(p.reason);
        case "constant": return [{ kind: "number", type: p.type, text: p.text, exact: decimal(p.text) }];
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
        case "sum": return [fold(p.argument)];
        case "union": return distinct(p.arguments.flatMap(evaluate));
        case "add": return [sum(p.arguments.map(argument => sum(evaluate(argument), true)), false)];
      }
    };
    return sum(evaluate(objective.projection), true);
  } catch (error) { return { kind: "unavailable", reason: error instanceof Error ? error.message : String(error) }; }
}
