import type { DeclarationMetadata, EffectiveBounds } from "../sessions/contract.ts";
import type { SolutionRecord, SolverSettings, SourceClosure, Tool } from "../toolchain/contract.ts";
import type { SourceContent } from "../workspace/workspace.ts";
import { array, fields, integer, JsonNumber, losslessJson, object, string } from "./json.ts";
import type { JsonValue } from "./json.ts";
import { ObjectiveModel } from "./objective-model.ts";
import { ResultDataset } from "./store.ts";

export const SAVED_RUN_FORMAT = "clafer-workbench-run";
export const SAVED_RUN_VERSION = 1;
export const SAVED_RUN_BYTES = 64 * 1024 * 1024;
export type ExportMembership = "all" | "working" | "matching" | "selected";

export interface SavedRunProvenance {
  readonly tool: Tool;
  readonly backend: string | null;
  readonly outcome: string;
  readonly membership: ExportMembership;
  readonly exportedAt: string;
  readonly requestedSettings: SolverSettings;
  readonly effectiveBounds: EffectiveBounds | null;
  readonly originalRunId: string;
  readonly originalRevision: number;
  readonly originalToolchainRevision: string;
}

export interface SavedRunBundle {
  readonly format: typeof SAVED_RUN_FORMAT;
  readonly version: typeof SAVED_RUN_VERSION;
  readonly source: SourceContent;
  readonly closure: SourceClosure;
  readonly declarations: DeclarationMetadata;
  readonly provenance: SavedRunProvenance;
  readonly records: readonly SolutionRecord[];
}

function toPlain(value: JsonValue): unknown {
  if (value === null || typeof value === "boolean" || typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(toPlain);
  if (value instanceof JsonNumber) {
    const n = Number(value.text);
    if (!Number.isFinite(n)) throw new Error("Non-finite metadata number in saved run");
    return n;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, JsonValue>)) out[k] = toPlain(v);
  return out;
}

function validateBundle(bundle: SavedRunBundle): SavedRunBundle {
  if (bundle.format !== SAVED_RUN_FORMAT || bundle.version !== SAVED_RUN_VERSION) {
    throw new Error("Unsupported saved-run format or version");
  }
  const src = bundle.source;
  if (!src || typeof src.title !== "string" || !src.title || typeof src.entry !== "string" || !src.entry || !src.files || typeof src.files !== "object" || Array.isArray(src.files)) {
    throw new Error("Saved run is missing valid source files");
  }
  const files: Record<string, string> = {};
  for (const [name, text] of Object.entries(src.files)) {
    if (!name || typeof text !== "string") throw new Error("Invalid source file in saved run");
    files[name] = text;
  }
  if (!Object.hasOwn(files, src.entry)) throw new Error("Saved run entry file is missing from source bundle");
  if (src.importBase !== undefined && typeof src.importBase !== "string") throw new Error("Invalid saved-run import base");

  const closure = bundle.closure;
  if (!closure || typeof closure.inputDigest !== "string" || !closure.inputDigest ||
    typeof closure.digest !== "string" || !closure.digest ||
    typeof closure.entry !== "string" || !closure.entry || !Array.isArray(closure.files)) {
    throw new Error("Saved run is missing captured import closure");
  }
  for (const f of closure.files) {
    if (!f || typeof f.id !== "string" || !f.id || typeof f.path !== "string" || !f.path || typeof f.text !== "string") {
      throw new Error("Invalid captured import entry in saved run");
    }
  }

  const prov = bundle.provenance;
  if (!prov || !["ide", "configure", "optimize"].includes(prov.tool) || !["all", "working", "matching", "selected"].includes(prov.membership) ||
    (prov.backend !== null && typeof prov.backend !== "string") ||
    typeof prov.outcome !== "string" || typeof prov.exportedAt !== "string" || typeof prov.originalRunId !== "string" || !prov.originalRunId ||
    !Number.isSafeInteger(prov.originalRevision) || prov.originalRevision < 0 || typeof prov.originalToolchainRevision !== "string" || !prov.originalToolchainRevision ||
    !prov.requestedSettings || typeof prov.requestedSettings !== "object" ||
    !["auto", "choco", "alloy", "z3"].includes(prov.requestedSettings.backend) ||
    !["ide", "configure", "optimize"].includes(prov.requestedSettings.tool) ||
    !Number.isSafeInteger(prov.requestedSettings.limit) || prov.requestedSettings.limit < 1) {
    throw new Error("Saved run provenance metadata is incomplete or invalid");
  }
  if (!Array.isArray(bundle.records)) throw new Error("Saved run records must be an array");
  const records: SolutionRecord[] = bundle.records.map(r => {
    if (!r || (r.kind !== "instance" && r.kind !== "trace") || typeof r.json !== "string") {
      throw new Error("Invalid solution record inside saved run");
    }
    return Object.freeze({ kind: r.kind, json: r.json });
  });

  // Atomically validate the captured declaration schema, objectives and every record before accepting the bundle.
  const association = {
    identity: {
      runId: prov.originalRunId,
      documentId: src.entry,
      revision: prov.originalRevision,
      sourceDigest: closure.inputDigest,
      toolchainRevision: prov.originalToolchainRevision,
    },
    closureDigest: closure.digest,
  };
  const dataset = new ResultDataset(association, bundle.declarations);
  if (records.length) dataset.append(association, records);
  if (bundle.declarations.objectives) new ObjectiveModel(dataset, bundle.declarations.objectives);

  return Object.freeze({
    format: SAVED_RUN_FORMAT,
    version: SAVED_RUN_VERSION,
    source: Object.freeze({
      title: src.title,
      entry: src.entry,
      files: Object.freeze(files),
      ...(src.importBase ? { importBase: src.importBase } : {}),
    }),
    closure: Object.freeze({
      inputDigest: closure.inputDigest,
      digest: closure.digest,
      entry: closure.entry,
      files: Object.freeze(closure.files.map(f => Object.freeze({ ...f }))),
    }),
    declarations: structuredClone(bundle.declarations),
    provenance: structuredClone(prov),
    records: Object.freeze(records),
  });
}

// [impl->req~saved-results~1]
export function validateSavedRun(bundle: SavedRunBundle): SavedRunBundle {
  return validateBundle(bundle);
}

// [impl->req~saved-results~1]
export function encodeSavedRun(bundle: SavedRunBundle): string {
  const valid = validateBundle(bundle);
  return JSON.stringify(valid, null, 2) + "\n";
}

// [impl->req~saved-results~1]
export function decodeSavedRun(text: string): SavedRunBundle {
  if (new TextEncoder().encode(text).length > SAVED_RUN_BYTES) {
    throw new Error("Saved run exceeds the 64 MiB import limit");
  }
  const raw = object(losslessJson(text));
  fields(raw, ["format", "version", "source", "closure", "declarations", "provenance", "records"]);
  const format = string(raw.format);
  const version = integer(raw.version);
  if (format !== SAVED_RUN_FORMAT || version !== SAVED_RUN_VERSION) {
    throw new Error("Unsupported saved-run format or version");
  }
  const rawRecords = array(raw.records).map(entry => {
    const rec = object(entry);
    fields(rec, ["kind", "json"]);
    const kind = string(rec.kind);
    if (kind !== "instance" && kind !== "trace") throw new Error("Invalid solution record kind in saved run");
    return { kind: kind as "instance" | "trace", json: string(rec.json) };
  });
  return validateBundle({
    format: SAVED_RUN_FORMAT,
    version: SAVED_RUN_VERSION,
    source: toPlain(raw.source!) as SourceContent,
    closure: toPlain(raw.closure!) as SourceClosure,
    declarations: toPlain(raw.declarations!) as DeclarationMetadata,
    provenance: toPlain(raw.provenance!) as SavedRunProvenance,
    records: rawRecords,
  });
}
