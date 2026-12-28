import type { Tool } from "../toolchain/contract.ts";
import type { Slot } from "../workspace/workspace.ts";

export interface EntryRoute {
  readonly basePath: string;
  readonly tool: Tool | null;
  readonly slot: Slot | null;
  readonly claferFileURL: string | null;
  readonly isLegacyAlias: boolean;
}

const TOOL_ALIASES: Readonly<Record<string, Tool>> = Object.freeze({
  ide: "ide",
  claferide: "ide",
  config: "configure",
  configure: "configure",
  claferconfigurator: "configure",
  moo: "optimize",
  optimize: "optimize",
  clafermoovisualizer: "optimize",
});

// [impl->req~catalogues-routes~1]
export function normalizeBasePath(basePath = ""): string {
  const trimmed = basePath.trim();
  if (!trimmed || trimmed === "/") return "";
  const withLead = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  const cleaned = withLead.replace(/\/+$/u, "");
  if (cleaned.split("/").some(seg => seg === "." || seg === "..")) {
    throw new Error(`Invalid deployment base path: ${basePath}`);
  }
  return cleaned;
}

export function stripBasePath(pathname: string, basePath = ""): string | null {
  const base = normalizeBasePath(basePath);
  if (!base) return pathname || "/";
  if (pathname === base) return "/";
  if (pathname.startsWith(`${base}/`)) return pathname.slice(base.length);
  return null;
}

export function toolFromAlias(segment: string): Tool | null {
  const alias = segment.toLowerCase();
  return Object.hasOwn(TOOL_ALIASES, alias) ? TOOL_ALIASES[alias]! : null;
}

// [impl->req~catalogues-routes~1]
export function isWorkbenchPagePath(pathname: string, basePath = ""): { tool: Tool | null; isLegacyAlias: boolean } | null {
  const rel = stripBasePath(pathname, basePath);
  if (rel === null) return null;
  if (rel === "/" || rel === "/index.html") return { tool: null, isLegacyAlias: false };
  const match = /^\/([^/]+)\/?$/u.exec(rel);
  if (!match) return null;
  const tool = toolFromAlias(match[1]!);
  return tool ? { tool, isLegacyAlias: true } : null;
}

// [impl->req~catalogues-routes~1]
export function parseExamplePath(pathname: string, basePath = ""): { tool: Tool | null; file: string } | null {
  const rel = stripBasePath(pathname, basePath);
  if (rel === null) return null;
  const decode = (segment: string): string | null => {
    try { return decodeURIComponent(segment); }
    catch { return null; }
  };
  // /<toolAlias>/Examples/<file>
  const toolScoped = /^\/([^/]+)\/Examples\/([^/]+)$/u.exec(rel);
  if (toolScoped) {
    const tool = toolFromAlias(toolScoped[1]!);
    const file = decode(toolScoped[2]!);
    if (tool && file) return { tool, file };
    return null;
  }
  // /Examples/<toolAlias>/<file>
  const explicit = /^\/Examples\/([^/]+)\/([^/]+)$/u.exec(rel);
  if (explicit) {
    const tool = toolFromAlias(explicit[1]!);
    const file = decode(explicit[2]!);
    if (tool && file) return { tool, file };
    return null;
  }
  // /Examples/<file>
  const direct = /^\/Examples\/([^/]+)$/u.exec(rel);
  if (direct) {
    const file = decode(direct[1]!);
    if (file) return { tool: null, file };
  }
  return null;
}

// [impl->req~catalogues-routes~1]
export function resolveEntryRoute(pathname: string, search: string, hash: string, basePath = ""): EntryRoute {
  const base = normalizeBasePath(basePath);
  const page = isWorkbenchPagePath(pathname, base);
  const params = new URLSearchParams(search);
  const rawUrl = params.get("claferFileURL")?.trim() || null;
  const hashMatch = /^#\/(ide|configure|optimize)\/(draft|reference)$/u.exec(hash);
  const hashTool = (hashMatch?.[1] as Tool | undefined) ?? null;
  const hashSlot = (hashMatch?.[2] as Slot | undefined) ?? null;
  return Object.freeze({
    basePath: base,
    tool: page?.tool ?? hashTool,
    slot: page?.tool ? null : hashSlot,
    claferFileURL: rawUrl,
    isLegacyAlias: page?.isLegacyAlias ?? false,
  });
}
