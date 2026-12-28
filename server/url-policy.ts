import path from "node:path";
import type { LoadedSource } from "../src/toolchain/contract.ts";

export interface AllowedModelUrlPrefix {
  readonly origin: string;
  readonly path: string;
}

const DISALLOWED_MODEL_TYPES = new Set([
  "text/html",
  "application/xhtml+xml",
  "application/json",
  "text/json",
  "application/xml",
  "text/xml",
]);

function hasUnsafeUrlPath(rawPath: string): boolean {
  if (/%2f|%5c|%00/iu.test(rawPath)) return true;
  let decodedPath: string;
  try { decodedPath = decodeURIComponent(rawPath); }
  catch { return true; }
  return decodedPath.includes("\\") || decodedPath.includes("\0") || /(?:^|\/)\.\.(?:\/|$)/u.test(decodedPath);
}

// [impl->req~deployment-rollout~1]
export function normalizeAllowedModelUrlPrefix(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || /[\s\\]/u.test(trimmed) || /(?:^|\/)\.\.(?:\/|$)/u.test(trimmed)) {
    throw new Error(`Invalid URL prefix in WORKBENCH_ALLOWED_MODEL_URLS: ${trimmed}`);
  }
  const schemeEnd = trimmed.indexOf("://");
  const pathStart = schemeEnd >= 0 ? trimmed.indexOf("/", schemeEnd + 3) : -1;
  const rawPath = pathStart >= 0 ? trimmed.slice(pathStart).split(/[?#]/u, 1)[0]! : "";
  if (rawPath && hasUnsafeUrlPath(rawPath)) {
    throw new Error(`Invalid URL prefix in WORKBENCH_ALLOWED_MODEL_URLS: ${trimmed}`);
  }
  let parsed: URL;
  try { parsed = new URL(trimmed); }
  catch { throw new Error(`Invalid URL prefix in WORKBENCH_ALLOWED_MODEL_URLS: ${trimmed}`); }
  if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash || trimmed.includes("?") || trimmed.includes("#")) {
    throw new Error(`WORKBENCH_ALLOWED_MODEL_URLS entries must be http(s) URL prefixes without credentials, query or fragment: ${trimmed}`);
  }
  if (hasUnsafeUrlPath(parsed.pathname)) {
    throw new Error(`Invalid URL prefix in WORKBENCH_ALLOWED_MODEL_URLS: ${trimmed}`);
  }
  const normalizedPath = parsed.pathname.replace(/\/+$/u, "");
  return `${parsed.origin}${normalizedPath}`;
}

// [impl->req~deployment-rollout~1]
export function normalizeAllowedModelUrls(raw: readonly string[] | undefined): readonly string[] {
  if (!raw || raw.length === 0) return Object.freeze([]);
  const seen = new Set<string>();
  for (const entry of raw) seen.add(normalizeAllowedModelUrlPrefix(entry));
  return Object.freeze([...seen]);
}

// [impl->req~deployment-rollout~1]
export function parseAllowedModelUrlPrefixes(raw: readonly string[] | undefined): readonly AllowedModelUrlPrefix[] {
  return Object.freeze(normalizeAllowedModelUrls(raw).map(entry => {
    const parsed = new URL(entry);
    return Object.freeze({ origin: parsed.origin, path: parsed.pathname.replace(/\/+$/u, "") });
  }));
}

// [impl->req~deployment-rollout~1]
// [impl->req~source-imports~1]
export function isAllowedModelUrl(parsed: URL, prefixes: readonly AllowedModelUrlPrefix[]): boolean {
  if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password || parsed.hash) return false;
  if (hasUnsafeUrlPath(parsed.pathname)) return false;
  return prefixes.some(prefix =>
    parsed.origin === prefix.origin &&
    (prefix.path === "" || parsed.pathname === prefix.path || parsed.pathname.startsWith(`${prefix.path}/`)),
  );
}

function isModelContentType(rawHeader: string | null): boolean {
  if (!rawHeader) return true;
  const semi = rawHeader.indexOf(";");
  const mediaType = (semi < 0 ? rawHeader : rawHeader.slice(0, semi)).trim().toLowerCase();
  if (!mediaType) return true;
  return !(DISALLOWED_MODEL_TYPES.has(mediaType) || mediaType.endsWith("+json") || mediaType.endsWith("+xml"));
}

// [impl->req~deployment-rollout~1]
// [impl->req~source-imports~1]
export async function loadAllowedModelUrl(
  rawUrl: string,
  prefixes: readonly AllowedModelUrlPrefix[],
  signal?: AbortSignal,
  timeoutMs = 30_000,
): Promise<LoadedSource> {
  if (/[\\\0\r\n]/u.test(rawUrl) || rawUrl.includes("#")) {
    throw new Error("A valid HTTP(S) model URL is required");
  }
  let current: URL;
  try { current = new URL(rawUrl); }
  catch { throw new Error("A valid HTTP(S) model URL is required"); }
  if (!isAllowedModelUrl(current, prefixes)) {
    throw new Error("This model URL is not permitted by WORKBENCH_ALLOWED_MODEL_URLS");
  }
  const maxBytes = 2 * 1024 * 1024;
  for (let hops = 0; ; hops++) {
    const timeout = AbortSignal.timeout(timeoutMs);
    const response = await fetch(current.href, {
      redirect: "manual",
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      headers: { "User-Agent": "clafer-workbench", Accept: "text/plain, */*" },
    });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      await response.body?.cancel().catch(() => {});
      const location = response.headers.get("location");
      if (!location || hops >= 5 || /[\\\0\r\n]/u.test(location) || location.includes("#")) {
        throw new Error("Too many or invalid redirects while loading model URL");
      }
      try { current = new URL(location.trim(), current); }
      catch { throw new Error("Invalid redirect while loading model URL"); }
      if (!isAllowedModelUrl(current, prefixes)) {
        throw new Error("Redirect target is not permitted by WORKBENCH_ALLOWED_MODEL_URLS");
      }
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new Error(`Model download failed (${response.status})`);
    }
    if (!isModelContentType(response.headers.get("content-type"))) {
      await response.body?.cancel().catch(() => {});
      throw new Error("The URL returned an HTML, JSON or XML document instead of a Clafer model");
    }
    const chunks: Uint8Array[] = [];
    let total = 0;
    if (response.body) {
      const reader = response.body.getReader();
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new Error("The model exceeds the 2 MiB source limit");
        }
        chunks.push(value);
      }
    }
    const text = new TextDecoder("utf-8").decode(Buffer.concat(chunks));
    const basename = path.posix.basename(decodeURIComponent(current.pathname));
    const entry = /\.cfr$/iu.test(basename) && !/[\\:\0]/.test(basename) ? basename : "model.cfr";
    return { title: entry, entry, files: { [entry]: text }, importBase: current.href };
  }
}
