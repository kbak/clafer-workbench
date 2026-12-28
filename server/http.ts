import type { SolutionViewRequest } from "../src/results/views.ts";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { AnalysisClient } from "../src/workspace/operations.ts";
import { ImportCache } from "./import-cache.ts";
import { SolverSessions, SessionError } from "./sessions.ts";
import type { SessionToolchain, SessionsOptions } from "./sessions.ts";
import { TOOLCHAIN } from "../src/toolchain/contract.ts";
import type { LoadedSource, SourceClosure, CompilerFormat, CompilerOptions, SolverSettings, SourceDocument, Tool } from "../src/toolchain/contract.ts";
import { isWorkbenchPagePath, normalizeBasePath, parseExamplePath, stripBasePath } from "../src/compat/routes.ts";
import { readExampleFile } from "./examples.ts";

interface Job { controller: AbortController; done: Promise<void> }
export interface ServiceOptions {
  readonly client: AnalysisClient & Partial<SessionToolchain> & {
    readonly verifyInstallation?: () => Promise<{ compiler: string; solver: string }>;
  };
  readonly assets: string;
  readonly host?: string;
  readonly port?: number;
  readonly basePath?: string;
  readonly allowedOrigins?: readonly string[];
  readonly allowedModelUrls?: readonly string[];
  readonly maxConcurrentJobs?: number;
  readonly workbenchVersion?: string;
  readonly sessions?: Omit<SessionsOptions, "client">;
}
class RequestError extends Error {
  readonly status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}
async function readRequest(req: IncomingMessage): Promise<Record<string, unknown>> {
  if (req.headers["content-type"]?.split(";")[0] !== "application/json") throw new RequestError(415, "Expected a JSON request");
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= 16 * 1024 * 1024) chunks.push(chunk);
  }
  if (size > 16 * 1024 * 1024) throw new RequestError(413, "The encoded request exceeds the 16 MiB limit");
  try {
    const body: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error();
    return body as Record<string, unknown>;
  } catch { throw new RequestError(400, "Invalid JSON request"); }
}
function sourceFrom(value: unknown): SourceDocument {
  const source = value as SourceDocument | null;
  if (!source || typeof source.documentId !== "string" || !source.documentId ||
    !Number.isSafeInteger(source.revision) || source.revision < 0 || typeof source.entry !== "string" ||
    !source.files || typeof source.files !== "object" || Array.isArray(source.files) ||
    Object.values(source.files).some(text => typeof text !== "string") ||
    (source.importBase !== undefined && typeof source.importBase !== "string")) throw new RequestError(400, "Invalid source snapshot");
  if (Object.values(source.files).reduce((size, text) => size + Buffer.byteLength(text), 0) > 2 * 1024 * 1024) throw new RequestError(413, "The editable source bundle exceeds the 2 MiB limit");
  return source;
}
function identifier(value: unknown): string {
  if (typeof value !== "string" || !/^[\da-f-]{36}$/.test(value)) throw new RequestError(400, "Invalid operation identity");
  return value;
}
function sendError(res: ServerResponse, status: number, message: string): void {
  if (res.destroyed) return;
  if (res.headersSent) { res.end(`${JSON.stringify({ type: "error", message })}\n`); return; }
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify({ error: message }));
}

async function readPackageVersion(): Promise<string> {
  try {
    const pkgPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../package.json");
    const parsed = JSON.parse(await readFile(pkgPath, "utf8")) as { version?: unknown };
    return typeof parsed.version === "string" && parsed.version ? parsed.version : "0.0.0";
  } catch { return "0.0.0"; }
}

// [impl->req~shell-transport~1]
// [impl->req~catalogues-routes~1]
// [impl->req~deployment-rollout~1]
export async function startService(options: ServiceOptions) {
  const host = options.host ?? "127.0.0.1";
  const basePath = normalizeBasePath(options.basePath ?? "");
  const maxConcurrentJobs = options.maxConcurrentJobs ?? 4;
  if (!Number.isSafeInteger(maxConcurrentJobs) || maxConcurrentJobs < 1 || maxConcurrentJobs > 64) {
    throw new Error("Invalid maxConcurrentJobs limit");
  }
  const workbenchVersion = options.workbenchVersion ?? await readPackageVersion();
  const jobs = new Map<string, Job>(), captures = new ImportCache();
  const sessions = options.client.openSession ? new SolverSessions({ ...options.sessions, client: options.client as AnalysisClient & SessionToolchain }) : null;
  const server = createServer((req, res) => { void handle(req, res).catch(error =>
    sendError(res, error instanceof RequestError || error instanceof SessionError ? error.status : 500, error instanceof Error ? error.message : "Request failed")); });
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(options.port ?? 0, host, resolve); });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No listening address was allocated");
  const isWildcard = host === "0.0.0.0" || host === "::";
  const displayHost = isWildcard ? "127.0.0.1" : host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
  const authority = `${displayHost}:${address.port}`, origin = `http://${authority}`;
  const allowedOriginSet = new Set<string>([origin]);
  if (isWildcard) {
    allowedOriginSet.add(`http://localhost:${address.port}`);
  }
  for (const raw of options.allowedOrigins ?? []) {
    const parsed = new URL(raw);
    if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password ||
      parsed.search || parsed.hash || (parsed.pathname !== "" && parsed.pathname !== "/")) {
      throw new Error(`Invalid allowed origin: ${raw}`);
    }
    allowedOriginSet.add(parsed.origin);
  }
  const allowedHostSet = new Set<string>([...allowedOriginSet].map(o => new URL(o).host));
  const allowedModelPrefixes = (options.allowedModelUrls ?? []).map(raw => {
    const parsed = new URL(raw);
    if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash) {
      throw new Error(`Invalid allowed model URL prefix: ${raw}`);
    }
    return { origin: parsed.origin, path: parsed.pathname.replace(/\/+$/u, "") };
  });

  function isAllowedModelUrl(parsed: URL): boolean {
    if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password || parsed.hash) return false;
    let decodedPath: string;
    try { decodedPath = decodeURIComponent(parsed.pathname); }
    catch { return false; }
    if (decodedPath.includes("\\") || decodedPath.includes("\0") || /(?:^|\/)\.\.(?:\/|$)/u.test(decodedPath)) return false;
    return allowedModelPrefixes.some(prefix =>
      parsed.origin === prefix.origin &&
      (prefix.path === "" || parsed.pathname === prefix.path || parsed.pathname.startsWith(`${prefix.path}/`)),
    );
  }

  async function loadAllowedModelUrl(rawUrl: string, signal: AbortSignal): Promise<LoadedSource> {
    let current: URL;
    try { current = new URL(rawUrl); }
    catch { throw new Error("A valid HTTP(S) model URL is required"); }
    if (!isAllowedModelUrl(current)) {
      throw new Error("This model URL is not permitted by WORKBENCH_ALLOWED_MODEL_URLS");
    }
    const maxBytes = 2 * 1024 * 1024;
    for (let hops = 0; ; hops++) {
      const response = await fetch(current.href, {
        redirect: "manual",
        signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
        headers: { "User-Agent": "clafer-workbench", Accept: "text/plain, */*" },
      });
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        await response.body?.cancel().catch(() => {});
        const location = response.headers.get("location");
        if (!location || hops >= 5) throw new Error("Too many or invalid redirects while loading model URL");
        try { current = new URL(location, current); }
        catch { throw new Error("Invalid redirect while loading model URL"); }
        if (!isAllowedModelUrl(current)) {
          throw new Error("Redirect target is not permitted by WORKBENCH_ALLOWED_MODEL_URLS");
        }
        continue;
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        throw new Error(`Model download failed (${response.status})`);
      }
      const mediaType = (response.headers.get("content-type") ?? "").trim().toLowerCase();
      if (/^(?:text\/html|application\/(?:xhtml\+xml|json|xml)|text\/xml)(?:;|$)/u.test(mediaType)) {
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

  async function loadBundledExample(rawUrl: string): Promise<LoadedSource | null> {
    let parsed: URL;
    try { parsed = new URL(rawUrl, `${origin}${basePath}/`); }
    catch { return null; }
    if (!allowedOriginSet.has(parsed.origin)) return null;
    const exPath = parseExamplePath(parsed.pathname, basePath);
    if (!exPath) return null;
    const loaded = await readExampleFile(exPath.tool, exPath.file);
    if (!loaded) return null;
    if (loaded.entry.kind !== "model") {
      throw new RequestError(400, "Choose a .cfr model URL; load saved .data datasets from the Optimize example catalogue or Add instances");
    }
    return { title: loaded.entry.file, entry: loaded.entry.file, files: { [loaded.entry.file]: loaded.text } };
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const reqHost = req.headers.host;
    if (!reqHost || !allowedHostSet.has(reqHost) || (req.headers.origin !== undefined && !allowedOriginSet.has(req.headers.origin))) {
      throw new RequestError(403, "This local workbench accepts only its own origin");
    }
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'");
    const pathname = new URL(req.url ?? "/", origin).pathname;
    const route = stripBasePath(pathname, basePath);
    if (route === null) throw new RequestError(404, "Not found");
    if (req.method === "GET" || req.method === "HEAD") {
      const isHead = req.method === "HEAD";
      if (route === "/api/health") {
        const payload = JSON.stringify({
          status: "ok",
          serviceId: sessions?.serviceId ?? null,
          basePath,
          sessions: sessions?.stats() ?? { active: 0, retained: 0, maxActive: 0, maxRetained: 0, leaseMs: 0 },
          jobs: { active: jobs.size, max: maxConcurrentJobs },
        });
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        res.end(isHead ? undefined : payload);
        return;
      }
      if (route === "/api/version") {
        let verified: { compiler: string; solver: string } | null = null;
        if (options.client.verifyInstallation) verified = await options.client.verifyInstallation();
        if (res.destroyed) return;
        const payload = JSON.stringify({
          workbench: { name: "clafer-workbench", version: workbenchVersion },
          basePath,
          toolchain: {
            version: TOOLCHAIN.version,
            repository: TOOLCHAIN.repository,
            revision: TOOLCHAIN.revision,
            languageRevision: TOOLCHAIN.languageRevision,
            compiler: verified?.compiler ?? null,
            solver: verified?.solver ?? null,
          },
        });
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        res.end(isHead ? undefined : payload);
        return;
      }
      if (isWorkbenchPagePath(pathname, basePath)) {
        const html = (await readFile(path.join(options.assets, "index.html"), "utf8"))
          .replace("</head>", `<meta name="workbench-base" content="${basePath}"></head>`)
          .replaceAll('href="/assets/', `href="${basePath}/assets/`)
          .replaceAll('src="/assets/', `src="${basePath}/assets/`);
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
        res.end(isHead ? undefined : html);
        return;
      }
      const exampleRoute = parseExamplePath(pathname, basePath);
      if (exampleRoute) {
        const loaded = await readExampleFile(exampleRoute.tool, exampleRoute.file);
        if (!loaded) throw new RequestError(404, "Not found");
        res.writeHead(200, { "Content-Type": loaded.mediaType, "Cache-Control": "no-store" });
        res.end(isHead ? undefined : loaded.text);
        return;
      }
      const files: Record<string, readonly [string, string]> = {
        "/assets/main.js": ["main.js", "text/javascript"], "/assets/main.css": ["main.css", "text/css"], "/THIRD_PARTY_NOTICES.txt": ["THIRD_PARTY_NOTICES.txt", "text/plain"],
      };
      const asset = files[route];
      if (!asset) throw new RequestError(404, "Not found");
      const data = await readFile(path.join(options.assets, asset[0]));
      res.writeHead(200, { "Content-Type": `${asset[1]}; charset=utf-8`, "Cache-Control": "no-store" });
      res.end(isHead ? undefined : data);
      return;
    }
    if (req.method !== "POST") throw new RequestError(405, "Method not allowed");
    if (route.startsWith("/api/session/")) {
      if (!sessions) throw new RequestError(501, "Persistent solver sessions are unavailable");
      const owner = identifier(req.headers["x-workbench-session"]), body = await readRequest(req);
      const respond = (status: number, value: unknown) => {
        res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        res.end(JSON.stringify(value));
      };
      if (route === "/api/session/hello") { respond(200, { serviceId: sessions.serviceId }); return; }
      if (body.serviceId !== sessions.serviceId) throw new RequestError(409, "The solver service restarted; reconnect without repeating commands and start a new session explicitly");
      const solver = identifier(body.sessionId);
      if (route === "/api/session/poll") { respond(200, sessions.poll(owner, solver, body.after as number)); return; }
      const requestId = identifier(body.requestId);
      if (route === "/api/session/action") {
        try { respond(202, sessions.action(owner, solver, requestId, body.action)); }
        catch (error) { if (error instanceof SessionError) throw error; throw new RequestError(400, error instanceof Error ? error.message : "Invalid solver action"); }
        return;
      }
      if (route !== "/api/session/start") throw new RequestError(404, "Not found");
      const source = sourceFrom(body.source), settings = body.settings as SolverSettings;
      if (!settings || typeof settings !== "object" || Array.isArray(settings)) throw new RequestError(400, "Solver settings are required");
      const reloadFrom = body.reloadFrom === undefined ? undefined : identifier(body.reloadFrom);
      if (body.useCache !== undefined && typeof body.useCache !== "boolean") throw new RequestError(400, "Invalid cache preference");
      const cachePreference = body.useCache === undefined ? {} : { useCache: body.useCache as boolean };
      let imports: SourceClosure | undefined;
      if (body.imports !== undefined) {
        const ref = body.imports as Pick<SourceClosure, "inputDigest" | "digest"> | null;
        if (!ref || typeof ref.inputDigest !== "string" || !/^[a-f0-9]{64}$/.test(ref.inputDigest) ||
          typeof ref.digest !== "string" || !/^[a-f0-9]{64}$/.test(ref.digest)) throw new RequestError(400, "Invalid import capture reference");
        const accepted = sessions.retryStart(owner, { sessionId: solver, requestId, source, settings, ...cachePreference,
          imports: ref, ...(reloadFrom === undefined ? {} : { reloadFrom }) });
        if (accepted) { respond(202, accepted); return; }
        imports = captures.get(owner, ref) ?? (reloadFrom ? sessions.capturedImports(owner, reloadFrom, source, ref) ?? undefined : undefined);
        if (!imports) throw new RequestError(409, "Captured imports are unavailable; Compile this source again before starting a solver");
      }
      try { respond(202, sessions.start(owner, { sessionId: solver, requestId, source, settings, ...cachePreference, ...(imports ? { imports } : {}), ...(reloadFrom === undefined ? {} : { reloadFrom }) })); }
      catch (error) { if (error instanceof SessionError) throw error; throw new RequestError(400, error instanceof Error ? error.message : "Invalid solver session"); }
      return;
    }
    if (!["/api/load-model", "/api/compile", "/api/compile-all", "/api/load-url", "/api/solve", "/api/solution-views", "/api/cancel"].includes(route)) throw new RequestError(404, "Not found");
    const session = identifier(req.headers["x-workbench-session"]), body = await readRequest(req);
    const requestId = identifier(body.requestId), key = `${session}:${requestId}`;
    if (route === "/api/cancel") {
      const job = jobs.get(key);
      if (!job) throw new RequestError(404, "No active operation for this session");
      job.controller.abort(); res.writeHead(202); res.end(); return;
    }
    if (jobs.has(key)) throw new RequestError(409, "Operation is already active");
    if (jobs.size >= maxConcurrentJobs) {
      throw new RequestError(429, maxConcurrentJobs === 4
        ? "Four operations are already active; wait or cancel one"
        : `${maxConcurrentJobs} operations are already active; wait or cancel one`);
    }
    const source = ["/api/load-url", "/api/solution-views"].includes(route) ? undefined : sourceFrom(body.source);
    if (route === "/api/load-url" && typeof body.url !== "string") throw new RequestError(400, "A model URL is required");
    const format = body.format ?? "json";
    if (route === "/api/compile" && !["json", "alloy", "html", "clafer", "core", "graph", "cvlgraph"].includes(String(format))) throw new RequestError(400, "Unsupported compiler format");
    const compiler = body.compiler as CompilerOptions | undefined;
    if (compiler !== undefined && (!compiler || typeof compiler !== "object" || Array.isArray(compiler))) throw new RequestError(400, "Invalid compiler options");
    const settings = body.settings as SolverSettings | undefined;
    if (route === "/api/solve" && (!settings || typeof settings !== "object" || Array.isArray(settings))) throw new RequestError(400, "Solver settings are required");
    const tool: Tool | undefined = body.tool === "ide" || body.tool === "configure" || body.tool === "optimize" ? body.tool : undefined;
    if (body.cancelRequested !== undefined && typeof body.cancelRequested !== "boolean") throw new RequestError(400, "Invalid cancellation state");
    let imports: SourceClosure | undefined;
    if (body.imports !== undefined) {
      const ref = body.imports as Pick<SourceClosure, "inputDigest" | "digest"> | null;
      if (!["/api/solve", "/api/load-model"].includes(route) || !ref || typeof ref !== "object" ||
        typeof ref.inputDigest !== "string" || !/^[a-f0-9]{64}$/.test(ref.inputDigest) ||
        typeof ref.digest !== "string" || !/^[a-f0-9]{64}$/.test(ref.digest)) throw new RequestError(400, "Invalid import capture reference");
      imports = captures.get(session, ref);
      if (!imports) throw new RequestError(409, "The captured imports are no longer available in this session. Compile this model again before running.");
    }
    const controller = new AbortController();
    if (body.cancelRequested) controller.abort();
    res.writeHead(200, { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" });
    const emit = (event: unknown) => { if (!res.destroyed) res.write(`${JSON.stringify(event)}\n`); };
    let resolveDone!: () => void;
    const done = new Promise<void>(resolve => { resolveDone = resolve; });
    jobs.set(key, { controller, done });
    const disconnect = () => { if (!res.writableEnded) controller.abort(); };
    res.on("close", disconnect);
    emit({ type: "started", requestId });
    try {
      const runOptions = { ...(tool ? { tool } : {}), ...(imports ? { imports } : {}), signal: controller.signal, onOutput: (event: unknown) => emit({ type: "output", event }) };
      if (route === "/api/compile-all" && !options.client.compileAll) throw new RequestError(501, "Complete compilation is unavailable");
      if (route === "/api/solution-views" && !options.client.solutionViews) throw new RequestError(501, "Solution rendering is unavailable");
      if (route === "/api/load-model" && !options.client.loadModel) throw new RequestError(501, "Model-only loading is unavailable");
      const value = route === "/api/load-model"
        ? await options.client.loadModel!(source!, runOptions)
        : route === "/api/solution-views"
        ? await options.client.solutionViews!(body.view as SolutionViewRequest, runOptions)
        : route === "/api/load-url"
        ? await (async () => {
            const bundled = await loadBundledExample(body.url as string);
            if (bundled) return bundled;
            if (allowedModelPrefixes.length > 0) return loadAllowedModelUrl(body.url as string, controller.signal);
            if (!options.client.loadSourceUrl) throw new RequestError(501, "URL loading is unavailable");
            return options.client.loadSourceUrl!(body.url as string, runOptions);
          })()
        : route === "/api/compile-all"
        ? await options.client.compileAll!(source!, { ...runOptions, ...(compiler ? { compiler } : {}) })
        : route === "/api/compile"
        ? await options.client.compile(source!, format as CompilerFormat, { ...runOptions, ...(compiler ? { compiler } : {}) })
        : await options.client.solve(source!, settings!, runOptions);
      if ("closure" in value && value.closure) captures.put(session, value.closure);
      emit({ type: "result", kind: route.slice("/api/".length), value });
      res.end();
    } catch (error) { sendError(res, 400, error instanceof Error ? error.message : "Native operation failed"); }
    finally { jobs.delete(key); res.off("close", disconnect); resolveDone(); }
  }
  return { origin, basePath, baseUrl: `${origin}${basePath}`, server, async close() {
    const running = [...jobs.values()];
    running.forEach(job => job.controller.abort());
    await Promise.allSettled([...running.map(job => job.done), ...(sessions ? [sessions.close()] : [])]);
    await new Promise<void>((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
      // Native jobs and sessions have settled. Also close browser preconnections,
      // which have no HTTP request and are not covered by closeIdleConnections.
      server.closeAllConnections();
    });
  } };
}
