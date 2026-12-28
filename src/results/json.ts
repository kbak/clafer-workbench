/** A JSON number token, never rounded through a JavaScript number. */
export class JsonNumber {
  readonly text: string;
  constructor(text: string) { this.text = text; Object.freeze(this); }
}
export type JsonValue = null | boolean | string | JsonNumber | readonly JsonValue[] | JsonObject;
export interface JsonObject { readonly [key: string]: JsonValue }

// [impl->req~result-values~1]
// [impl->req~scale-accessibility~1]
/** Strict JSON, including duplicate-key and trailing-data rejection. */
export function losslessJson(text: string): JsonValue {
  let at = 0;
  const len = text.length;
  const number = /-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/y;
  function fail(): never { throw new Error(`Invalid result JSON at character ${at + 1}`); }
  function space(): void {
    while (at < len) {
      const code = text.charCodeAt(at);
      if (code === 32 || code === 9 || code === 10 || code === 13) at++;
      else break;
    }
  }
  function string(): string {
    const start = at++;
    let escaped = false;
    while (at < len) {
      const code = text.charCodeAt(at++);
      if (code === 34) {
        if (!escaped) return text.slice(start + 1, at - 1);
        try { return JSON.parse(text.slice(start, at)) as string; } catch { fail(); }
      }
      if (code < 32) fail();
      if (code === 92) { escaped = true; at++; }
    }
    return fail();
  }
  function value(depth: number): JsonValue {
    space();
    if (depth > 512) throw new Error("Result JSON exceeds the supported nesting depth (512)");
    const c = text[at];
    if (c === '"') return string();
    if (c === "{") {
      const object: Record<string, JsonValue> = Object.create(null) as Record<string, JsonValue>;
      at++; space();
      if (text[at] === "}") { at++; return Object.freeze(object); }
      while (at < len) {
        space(); if (text[at] !== '"') fail();
        const key = string();
        if (Object.hasOwn(object, key)) throw new Error(`Duplicate result JSON field: ${key}`);
        space(); if (text[at++] !== ":") fail();
        object[key] = value(depth + 1);
        space();
        const next = text[at];
        if (next === "}") { at++; return Object.freeze(object); }
        if (next !== ",") fail();
        at++;
      }
      fail();
    }
    if (c === "[") {
      const array: JsonValue[] = [];
      at++; space();
      if (text[at] === "]") { at++; return Object.freeze(array); }
      while (at < len) {
        array.push(value(depth + 1));
        space();
        const next = text[at];
        if (next === "]") { at++; return Object.freeze(array); }
        if (next !== ",") fail();
        at++;
      }
      fail();
    }
    if (c === "n" && text.startsWith("null", at)) { at += 4; return null; }
    if (c === "t" && text.startsWith("true", at)) { at += 4; return true; }
    if (c === "f" && text.startsWith("false", at)) { at += 5; return false; }
    number.lastIndex = at;
    const match = number.exec(text);
    if (!match) return fail();
    at = number.lastIndex;
    return new JsonNumber(match[0]);
  }
  const result = value(0); space(); if (at !== len) fail(); return result;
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
