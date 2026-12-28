import type { MatrixModel } from "./matrix.ts";
import type { ResultDeclaration } from "./schema.ts";

export interface ConstraintIssue {
  readonly projection: string;
  readonly declaration: string;
  readonly message: string;
}
export interface FeatureConstraints {
  readonly text: string | null;
  readonly choices: number;
  readonly issues: readonly ConstraintIssue[];
}

// [impl->req~feature-constraints~1]
export function featureConstraints(model: MatrixModel): FeatureConstraints {
  const schema = model.dataset.schema, lines: string[] = [], issues: ConstraintIssue[] = [];
  // Names originate in native declaration metadata. Match the pinned lexer's
  // letters/digits/apostrophes and reject keywords/special names so exports stay valid.
  const name = /^[A-Za-zÀ-ÖØ-öø-ÿ][A-Za-zÀ-ÖØ-öø-ÿ0-9_']*$/u;
  // Reserved words from pinned 0.6.2 ClaferLexer.Keywords plus built-in special and primitive names.
  const reserved = new Set([
    "root", "this", "parent", "children", "dref", "noclafer", "clafer",
    "decimal", "double", "int", "integer", "real", "string",
    "F", "G", "U", "W", "X",
    "abstract", "after", "all", "always", "and", "assert", "before", "between", "disj", "each",
    "else", "enum", "eventually", "final", "finally", "finalref", "finaltarget", "follow",
    "globally", "historically", "if", "in", "initial", "initially", "let", "lonce", "lone",
    "max", "maximize", "min", "minimize", "must", "mux", "never", "next", "no", "not", "once",
    "one", "opt", "or", "precede", "previous", "product", "since", "some", "sometime", "sum",
    "then", "together", "triggered", "until", "weakuntil", "xor",
  ]);
  const namespaces = new Map<string | null, readonly ResultDeclaration[]>();
  const declarationsAt = (parent: string | null): readonly ResultDeclaration[] => {
    let found = namespaces.get(parent);
    if (!found) {
      const parents = new Set(parent === null ? [null] : schema.lineage(parent).map(d => d.uid));
      found = schema.declarations.filter(d => parents.has(d.shape.parent)); namespaces.set(parent, found);
    }
    return found;
  };
  const choices = model.activeFilters().filter(({ filter }) => filter.choice !== "any");
  for (const { row, filter } of choices) {
    const declarations = schema.project(row.path);
    let parent: string | null = null, error: string | null = null;
    const names: string[] = [];
    for (const declaration of declarations) {
      const segment = declaration.path.at(-1)!;
      if (parent !== null && schema.reference(parent)) {
        error = `The path crosses reference-valued ${names.join("/")}; native navigation may follow its target instead of this child. Write this constraint manually or change the choice.`; break;
      }
      if (!name.test(segment) || reserved.has(segment) || /^bv[1-9][0-9]*$/u.test(segment) || (parent !== null && segment === "ref")) {
        error = `The name ${JSON.stringify(segment)} cannot be exported as a Clafer path.`; break;
      }
      const matches: readonly ResultDeclaration[] = declarationsAt(parent).filter(d => d.path.at(-1) === segment);
      if (matches.length !== 1 || matches[0]!.uid !== declaration.uid) {
        error = `The name ${segment} is ambiguous in ${names.length ? names.join("/") : "the model root"}. Write this constraint manually or change the choice.`; break;
      }
      names.push(segment); parent = declaration.uid;
    }
    if (error) issues.push({ projection: row.names.join("/"), declaration: row.declaration.path.join("/"), message: error });
    else lines.push(`[ ${filter.choice === "require" ? "some" : "no"} root.${names.join(".")} ]`);
  }
  return { text: issues.length ? null : lines.join("\n") + (lines.length ? "\n" : ""), choices: choices.length, issues };
}
