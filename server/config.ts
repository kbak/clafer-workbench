import { normalizeBasePath } from "../src/compat/routes.ts";

export interface ServiceConfig {
  readonly host: string;
  readonly port: number;
  readonly basePath: string;
  readonly allowedOrigins: readonly string[];
  readonly allowedModelUrls: readonly string[];
  readonly maxConcurrentJobs: number;
  readonly sessions: {
    readonly maxActive: number;
    readonly maxRetained: number;
    readonly leaseMs: number;
    readonly historyBytes: number;
  };
}

export const DEFAULT_SERVICE_CONFIG: ServiceConfig = Object.freeze({
  host: "127.0.0.1",
  port: 4173,
  basePath: "",
  allowedOrigins: Object.freeze([]),
  allowedModelUrls: Object.freeze([]),
  maxConcurrentJobs: 4,
  sessions: Object.freeze({
    maxActive: 8,
    maxRetained: 16,
    leaseMs: 15 * 60_000,
    historyBytes: 64 * 1024 * 1024,
  }),
});

function parseIntSetting(raw: string | undefined, name: string, fallback: number, min: number, max: number): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  if (!/^\d+$/u.test(raw.trim())) throw new Error(`${name} must be an integer between ${min} and ${max}`);
  const value = Number(raw.trim());
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}`);
  }
  return value;
}

function parseBasePath(raw: string | undefined): string {
  if (raw === undefined || raw.trim() === "") return "";
  const trimmed = raw.trim();
  if (/[\s?#\\]/u.test(trimmed) || /(?:^|\/)\.\.(?:\/|$)/u.test(trimmed)) {
    throw new Error("WORKBENCH_BASE_PATH must be a clean URL path prefix without whitespace, traversal, query or hash");
  }
  return normalizeBasePath(trimmed);
}

function parseAllowedOrigins(raw: string | undefined): readonly string[] {
  if (raw === undefined || raw.trim() === "") return Object.freeze([]);
  const seen = new Set<string>();
  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    let parsed: URL;
    try { parsed = new URL(trimmed); }
    catch { throw new Error(`Invalid origin in WORKBENCH_ALLOWED_ORIGINS: ${trimmed}`); }
    if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password ||
      parsed.search || parsed.hash || (parsed.pathname !== "" && parsed.pathname !== "/")) {
      throw new Error(`WORKBENCH_ALLOWED_ORIGINS entries must be bare http(s) origins without path, query, fragment or credentials: ${trimmed}`);
    }
    seen.add(parsed.origin);
  }
  return Object.freeze([...seen]);
}

function parseAllowedModelUrls(raw: string | undefined): readonly string[] {
  if (raw === undefined || raw.trim() === "") return Object.freeze([]);
  const seen = new Set<string>();
  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    if (/[\s\\]/u.test(trimmed) || /(?:^|\/)\.\.(?:\/|$)/u.test(trimmed)) {
      throw new Error(`Invalid URL prefix in WORKBENCH_ALLOWED_MODEL_URLS: ${trimmed}`);
    }
    let parsed: URL;
    try { parsed = new URL(trimmed); }
    catch { throw new Error(`Invalid URL prefix in WORKBENCH_ALLOWED_MODEL_URLS: ${trimmed}`); }
    if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash) {
      throw new Error(`WORKBENCH_ALLOWED_MODEL_URLS entries must be http(s) URL prefixes without credentials, query or fragment: ${trimmed}`);
    }
    const normalizedPath = parsed.pathname.replace(/\/+$/u, "");
    seen.add(`${parsed.origin}${normalizedPath}`);
  }
  return Object.freeze([...seen]);
}

// [impl->req~deployment-rollout~1]
export function parseServiceConfig(env: Readonly<Record<string, string | undefined>>): ServiceConfig {
  const host = (env.WORKBENCH_HOST ?? DEFAULT_SERVICE_CONFIG.host).trim();
  if (!host || /[\s/\\]/u.test(host)) {
    throw new Error("WORKBENCH_HOST must be a non-empty bind host or IP address");
  }
  const port = parseIntSetting(env.WORKBENCH_PORT, "WORKBENCH_PORT", DEFAULT_SERVICE_CONFIG.port, 0, 65535);
  const basePath = parseBasePath(env.WORKBENCH_BASE_PATH);
  const allowedOrigins = parseAllowedOrigins(env.WORKBENCH_ALLOWED_ORIGINS);
  const allowedModelUrls = parseAllowedModelUrls(env.WORKBENCH_ALLOWED_MODEL_URLS);
  const maxConcurrentJobs = parseIntSetting(env.WORKBENCH_MAX_CONCURRENT_JOBS, "WORKBENCH_MAX_CONCURRENT_JOBS", DEFAULT_SERVICE_CONFIG.maxConcurrentJobs, 1, 64);
  const maxActive = parseIntSetting(env.WORKBENCH_MAX_ACTIVE_SESSIONS, "WORKBENCH_MAX_ACTIVE_SESSIONS", DEFAULT_SERVICE_CONFIG.sessions.maxActive, 1, 128);
  const retainedDefault = Math.max(DEFAULT_SERVICE_CONFIG.sessions.maxRetained, maxActive);
  const maxRetained = parseIntSetting(env.WORKBENCH_MAX_RETAINED_SESSIONS, "WORKBENCH_MAX_RETAINED_SESSIONS", retainedDefault, 1, 512);
  if (maxRetained < maxActive) {
    throw new Error("WORKBENCH_MAX_RETAINED_SESSIONS must be greater than or equal to WORKBENCH_MAX_ACTIVE_SESSIONS");
  }
  const leaseMs = parseIntSetting(env.WORKBENCH_SESSION_LEASE_MS, "WORKBENCH_SESSION_LEASE_MS", DEFAULT_SERVICE_CONFIG.sessions.leaseMs, 1000, 24 * 60 * 60_000);
  const historyBytes = parseIntSetting(env.WORKBENCH_HISTORY_BYTES, "WORKBENCH_HISTORY_BYTES", DEFAULT_SERVICE_CONFIG.sessions.historyBytes, 64 * 1024, 512 * 1024 * 1024);
  return Object.freeze({
    host,
    port,
    basePath,
    allowedOrigins,
    allowedModelUrls,
    maxConcurrentJobs,
    sessions: Object.freeze({ maxActive, maxRetained, leaseMs, historyBytes }),
  });
}
