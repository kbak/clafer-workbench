import type { SolutionViewRequest, SolutionViews } from "../results/views.ts";
import type { AnalysisClient, ClientOptions } from "../workspace/operations.ts";
import type { LoadedModel, LoadedSource, CompileAllResult, CompileResult, CompilerFormat, SolverSettings, SolveResult, SourceDocument } from "../toolchain/contract.ts";

// [impl->req~shell-transport~1]
export class NativeClient implements AnalysisClient {
  readonly origin: string;
  readonly sessionId: string;
  readonly changed: () => void;
  constructor(origin: string, sessionId: string, changed: () => void = () => {}) {
    this.origin = origin; this.sessionId = sessionId; this.changed = changed;
  }
  solutionViews(request: SolutionViewRequest, options: ClientOptions): Promise<SolutionViews> {
    return this.request("solution-views", { view: request }, options) as Promise<SolutionViews>;
  }
  loadSourceUrl(url: string, options: ClientOptions): Promise<LoadedSource> {
    return this.request("load-url", { url }, options) as Promise<LoadedSource>;
  }
  loadModel(source: SourceDocument, options: ClientOptions): Promise<LoadedModel> {
    return this.request("load-model", { source, ...(options.tool ? { tool: options.tool } : {}), imports: options.imports ? { inputDigest: options.imports.inputDigest, digest: options.imports.digest } : undefined }, options) as Promise<LoadedModel>;
  }
  compileAll(source: SourceDocument, options: ClientOptions): Promise<CompileAllResult> {
    return this.request("compile-all", { source, ...(options.tool ? { tool: options.tool } : {}), compiler: options.compiler }, options) as Promise<CompileAllResult>;
  }
  compile(source: SourceDocument, format: CompilerFormat, options: ClientOptions): Promise<CompileResult> {
    return this.request("compile", { source, format, ...(options.tool ? { tool: options.tool } : {}), compiler: options.compiler }, options) as Promise<CompileResult>;
  }
  solve(source: SourceDocument, settings: SolverSettings, options: ClientOptions): Promise<SolveResult> {
    return this.request("solve", { source, settings, imports: options.imports ? { inputDigest: options.imports.inputDigest, digest: options.imports.digest } : undefined }, options) as Promise<SolveResult>;
  }
  private async request(kind: "load-model" | "compile" | "compile-all" | "load-url" | "solve" | "solution-views", body: object, options: ClientOptions): Promise<LoadedModel | CompileResult | CompileAllResult | LoadedSource | SolveResult | SolutionViews> {
    const requestId = crypto.randomUUID();
    const headers = { "Content-Type": "application/json", "X-Workbench-Session": this.sessionId };
    const cancel = () => { void fetch(`${this.origin}/api/cancel`, { method: "POST", headers, body: JSON.stringify({ requestId }) }).catch(() => {}); };
    options.signal.addEventListener("abort", cancel);
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    try {
      const response = await fetch(`${this.origin}/api/${kind}`, { method: "POST", headers, body: JSON.stringify({ ...body, requestId, cancelRequested: options.signal.aborted }) });
      if (!response.ok) {
        const raw = await response.text().catch(() => "");
        let message: string | undefined;
        try { const parsed = JSON.parse(raw) as { error?: unknown }; if (typeof parsed?.error === "string" && parsed.error) message = parsed.error; } catch { /* non-JSON proxy error */ }
        throw new Error(message ?? `Request failed (${response.status}${response.statusText ? ` ${response.statusText}` : ""})`);
      }
      if (!response.body) throw new Error("The native output stream is unavailable");
      reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "", terminal: LoadedModel | CompileResult | CompileAllResult | LoadedSource | SolveResult | SolutionViews | undefined;
      while (true) {
        const { value, done } = await reader.read();
        buffer += decoder.decode(value, { stream: !done });
        let newline: number;
        while ((newline = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, newline); buffer = buffer.slice(newline + 1);
          if (!line) continue;
          const event = JSON.parse(line);
          if (terminal) throw new Error("Unexpected data after the terminal response");
          if (event.type === "started" && event.requestId === requestId) { if (options.signal.aborted) cancel(); }
          else if (event.type === "output") { options.onOutput(event.event); this.changed(); }
          else if (event.type === "result" && event.kind === kind) terminal = event.value;
          else if (event.type === "error") throw new Error(event.message);
          else throw new Error("Unrecognized native response");
        }
        if (done) break;
      }
      if (buffer.trim() || !terminal) throw new Error("Connection ended before a complete native result arrived");
      return terminal;
    } catch (error) {
      await reader?.cancel().catch(() => {});
      throw error;
    } finally { options.signal.removeEventListener("abort", cancel); reader?.releaseLock(); }
  }
}
