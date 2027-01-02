import type { Declaration, DeclarationShape } from "../sessions/contract.ts";

export interface ResultDeclaration extends Declaration { readonly shape: DeclarationShape }
const primitive = (value: unknown): value is string => typeof value === "string" &&
  (/^(?:int|integer|decimal|double|real|string)$/u.test(value) || (/^bv[1-9][0-9]*$/u.test(value) && Number(value.slice(2)) <= 65536));
function interval(value: unknown): value is DeclarationShape["cardinality"] {
  if (!value || typeof value !== "object" || !("min" in value) || !("max" in value)) return false;
  return Number.isSafeInteger(value.min) && Number.isSafeInteger(value.max) && Number(value.min) >= 0 &&
    (value.max === -1 || Number(value.max) >= Number(value.min));
}
function nullableId(value: unknown): value is string | null { return value === null || (typeof value === "string" && value.length > 0); }

const MAX_SCHEMA_RELATIONSHIPS = 1_000_000;

// [impl->req~result-schema~1]
/** Declaration, containment and inheritance identities stay separate from concrete IDs. */
export class ResultSchema {
  readonly declarations: readonly ResultDeclaration[];
  readonly #byUid = new Map<string, ResultDeclaration>();
  readonly #children = new Map<string | null, readonly ResultDeclaration[]>();
  readonly #childMaps = new Map<string | null, ReadonlyMap<string, ResultDeclaration>>();
  readonly #lineages = new Map<string, readonly ResultDeclaration[]>();
  constructor(input: readonly Declaration[]) {
    if (!Array.isArray(input)) throw new Error("Invalid declaration metadata");
    // Bound derived work as well as input size: a short inheritance chain can
    // otherwise expand quadratically before the native process deadline exists.
    let relationships = 0;
    const charge = (count: number): void => {
      relationships += count;
      if (relationships > MAX_SCHEMA_RELATIONSHIPS) throw new Error("Declaration expansion exceeds the 1,000,000 relationship limit; raw records remain available");
    };
    const directChildren = new Map<string | null, ResultDeclaration[]>();
    for (const item of input) {
      const s = item?.shape;
      if (!item || typeof item.uid !== "string" || !item.uid || /[\s$\0]/u.test(item.uid) || this.#byUid.has(item.uid) ||
        typeof item.abstract !== "boolean" || !Array.isArray(item.path) || !item.path.length ||
        item.path.some((part: unknown) => typeof part !== "string" || !part) || !s || !nullableId(s.parent) || !nullableId(s.super) ||
        !interval(s.cardinality) || !interval(s.groupCardinality) || typeof s.groupCardinality.keyword !== "boolean" || !nullableId(s.wireReference) ||
        (s.reference !== null && (!s.reference || typeof s.reference.set !== "boolean" || !Array.isArray(s.reference.targets) ||
          s.reference.targets.some((target: unknown) => typeof target !== "string" || !target) || new Set(s.reference.targets).size !== s.reference.targets.length ||
          !(s.reference.primitive === null || primitive(s.reference.primitive))))) throw new Error("Invalid result declaration shape");
      const copy = Object.freeze({ ...item, path: Object.freeze([...item.path]), shape: Object.freeze({ ...s,
        cardinality: Object.freeze({ ...s.cardinality }), groupCardinality: Object.freeze({ ...s.groupCardinality }),
        reference: s.reference === null ? null : Object.freeze({ ...s.reference, targets: Object.freeze([...s.reference.targets]) }) }) });
      this.#byUid.set(copy.uid, copy);
      if (!copy.abstract) {
        const children = directChildren.get(copy.shape.parent) ?? [];
        children.push(copy); directChildren.set(copy.shape.parent, children);
      }
    }
    this.declarations = Object.freeze([...this.#byUid.values()]);
    for (const d of this.declarations) {
      for (const id of [d.shape.parent, d.shape.super, ...(d.shape.reference?.targets ?? [])]) if (id !== null) this.declaration(id);
      const wire = d.shape.wireReference;
      if (wire !== null && !primitive(wire)) this.declaration(wire);
      const ref = d.shape.reference;
      const normalized = (type: string | null) => type === "integer" ? "int" : type;
      if ((ref && ref.primitive !== null && ref.targets.length > 0) || (wire !== null && (!ref ||
        (primitive(wire) ? normalized(wire) !== normalized(ref.primitive) : !ref.targets.includes(wire))))) {
        throw new Error("Inconsistent declaration reference metadata");
      }
      const path: string[] = [], seen = new Set<string>();
      for (let at: ResultDeclaration | null = d; at; at = at.shape.parent === null ? null : this.declaration(at.shape.parent)) {
        charge(1);
        if (seen.has(at.uid)) throw new Error("Cyclic declaration containment"); seen.add(at.uid); path.push(at.path.at(-1)!);
      }
      path.reverse();
      if (JSON.stringify(path) !== JSON.stringify(d.path)) throw new Error("Declaration path disagrees with containment");
      const lineage: ResultDeclaration[] = []; seen.clear();
      for (let at: ResultDeclaration | null = d; at; at = at.shape.super === null ? null : this.declaration(at.shape.super)) {
        charge(1);
        if (seen.has(at.uid)) throw new Error("Cyclic declaration inheritance"); seen.add(at.uid); lineage.push(at);
      }
      this.#lineages.set(d.uid, Object.freeze(lineage));
    }
    for (const parent of [null, ...this.declarations.map(d => d.uid)]) {
      const parents = parent === null ? [null] : this.lineage(parent).map(d => d.uid);
      const children: ResultDeclaration[] = [];
      for (const uid of parents) {
        const direct = directChildren.get(uid) ?? [];
        charge(direct.length);
        for (const child of direct) children.push(child);
      }
      const list = Object.freeze(children);
      this.#children.set(parent, list);
      this.#childMaps.set(parent, new Map(list.map(d => [d.uid, d])));
    }
    Object.freeze(this);
  }
  // [impl->req~saved-results~1]
  compatibleWith(other: ResultSchema): boolean {
    // Compare the full captured schema, including declarations absent from records.
    // Use fixed field order and sorted set-valued targets, not object serialization order.
    const signature = (d: ResultDeclaration): string => {
      const s = d.shape, r = s.reference;
      const primitive = (p: string | null) => p === "integer" ? "int" : p;
      return JSON.stringify([d.uid, d.path, d.abstract, s.parent, s.super,
        s.cardinality.min, s.cardinality.max, s.groupCardinality.min, s.groupCardinality.max, s.groupCardinality.keyword,
        primitive(s.wireReference), r && [primitive(r.primitive), [...r.targets].sort(), r.set]]);
    };
    return this.declarations.length === other.declarations.length && this.declarations.every(d => {
      const target = other.#byUid.get(d.uid);
      return target !== undefined && signature(d) === signature(target);
    });
  }
  declaration(uid: string): ResultDeclaration {
    const result = this.#byUid.get(uid); if (!result) throw new Error(`Unknown declaration: ${uid}`); return result;
  }
  lineage(uid: string): readonly ResultDeclaration[] { this.declaration(uid); return this.#lineages.get(uid)!; }
  reference(uid: string): DeclarationShape["reference"] { return this.lineage(uid).find(d => d.shape.reference !== null)?.shape.reference ?? null; }
  children(uid: string | null): readonly ResultDeclaration[] {
    if (uid !== null) this.declaration(uid); return this.#children.get(uid)!;
  }
  hasChild(parentUid: string | null, childUid: string): boolean {
    if (parentUid !== null) this.declaration(parentUid);
    return this.#childMaps.get(parentUid)!.has(childUid);
  }
  project(path: readonly string[]): readonly ResultDeclaration[] {
    if (!path.length) throw new Error("An empty path is not a declaration projection");
    let parent: string | null = null; const result: ResultDeclaration[] = [];
    for (const uid of path) {
      const d = this.#childMaps.get(parent)?.get(uid);
      if (!d) throw new Error(`Unknown declaration path: ${JSON.stringify(path)}`);
      result.push(d); parent = uid;
    }
    return Object.freeze(result);
  }
  concrete(id: string): ResultDeclaration {
    // This is the pinned native useuids protocol, not a display-name heuristic.
    const match = /^([^$]+)(?:\$[0-9]+)?$/u.exec(id);
    if (!match) throw new Error(`Invalid native concrete identity: ${id}`);
    return this.declaration(match[1]!);
  }
}
