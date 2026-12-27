/** A JSON number token, never rounded through a JavaScript number. */
export class JsonNumber {
  readonly text: string;
  constructor(text: string) { this.text = text; Object.freeze(this); }
}
export type JsonValue = null | boolean | string | JsonNumber | readonly JsonValue[] | JsonObject;
export interface JsonObject { readonly [key: string]: JsonValue }

// [impl->req~result-values~1]
/** Strict JSON, including duplicate-key and trailing-data rejection. */
export function losslessJson(text: string): JsonValue {
  let at = 0;
  const number = /-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/y;
  function fail(): never { throw new Error(`Invalid result JSON at character ${at + 1}`); }
  function space(): void { while (at < text.length && /[\x20\t\n\r]/u.test(text[at]!)) at++; }
  function string(): string {
    const start = at++;
    while (at < text.length) {
      const c = text[at++];
      if (c === '"') {
        try { return JSON.parse(text.slice(start, at)) as string; } catch { fail(); }
      }
      if (c === "\\") at++;
    }
    return fail();
  }
  function value(depth: number): JsonValue {
    space();
    if (depth > 512) throw new Error("Result JSON exceeds the supported nesting depth (512)");
    const c = text[at];
    if (c === '"') return string();
    if (c === "{" || c === "[") {
      const object: Record<string, JsonValue> = Object.create(null) as Record<string, JsonValue>;
      const array: JsonValue[] = [], end = c === "{" ? "}" : "]";
      at++; space();
      if (text[at] === end) { at++; return Object.freeze(c === "{" ? object : array); }
      while (at < text.length) {
        if (c === "{") {
          space(); if (text[at] !== '"') fail();
          const key = string();
          if (Object.hasOwn(object, key)) throw new Error(`Duplicate result JSON field: ${key}`);
          space(); if (text[at++] !== ":") fail();
          object[key] = value(depth + 1);
        } else array.push(value(depth + 1));
        space();
        if (text[at] === end) { at++; return Object.freeze(c === "{" ? object : array); }
        if (text[at++] !== ",") fail();
      }
      fail();
    }
    for (const [token, result] of [["null", null], ["true", true], ["false", false]] as const) {
      if (text.startsWith(token, at)) { at += token.length; return result; }
    }
    number.lastIndex = at;
    const match = number.exec(text);
    if (!match) return fail();
    at = number.lastIndex;
    return new JsonNumber(match[0]);
  }
  const result = value(0); space(); if (at !== text.length) fail(); return result;
}

export function object(value: JsonValue | undefined): JsonObject {
  if (!value || typeof value !== "object" || value instanceof JsonNumber || Array.isArray(value)) throw new Error("Expected a result object");
  return value as JsonObject;
}
export function fields(value: JsonObject, required: readonly string[], optional: readonly string[] = []): void {
  if (required.some(key => !Object.hasOwn(value, key)) || Object.keys(value).some(key => !required.includes(key) && !optional.includes(key))) {
    throw new Error("Unexpected or missing result fields");
  }
}
export function array(value: JsonValue | undefined): readonly JsonValue[] {
  if (!Array.isArray(value)) throw new Error("Expected a result array"); return value;
}
export function string(value: JsonValue | undefined): string {
  if (typeof value !== "string") throw new Error("Expected a result string"); return value;
}
export function integer(value: JsonValue | undefined): number {
  if (!(value instanceof JsonNumber) || !/^-?(?:0|[1-9][0-9]*)$/u.test(value.text) || !Number.isSafeInteger(Number(value.text))) {
    throw new Error("Expected a bounded metadata integer");
  }
  return Number(value.text);
}
