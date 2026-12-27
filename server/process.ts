import { spawn } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import type { ProcessEnd, ProcessResult, RawOutput } from "../src/toolchain/contract.ts";

export interface ProcessOptions {
  readonly cwd: string;
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
  readonly maxOutputBytes?: number;
  readonly onOutput?: (output: RawOutput) => void;
}

// [impl->req~native-process~1]
export function runProcess(command: string, args: readonly string[], options: ProcessOptions): Promise<ProcessResult> {
  const timeoutMs = options.timeoutMs ?? 60_000;
  const maxOutputBytes = options.maxOutputBytes ?? 64 * 1024 * 1024;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || !Number.isSafeInteger(maxOutputBytes) || maxOutputBytes < 1) {
    throw new RangeError("A positive process deadline and output budget are required");
  }
  if (options.signal?.aborted) return Promise.resolve({ end: "cancelled", code: null, signal: null, stdout: "", stderr: "" });
  return new Promise((resolve) => {
    const child = spawn(command, [...args], { cwd: options.cwd, shell: false,
      detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe"] });
    const decoders = { stdout: new StringDecoder("utf8"), stderr: new StringDecoder("utf8") };
    const chunks: Record<"stdout" | "stderr", string[]> = { stdout: [], stderr: [] };
    let end: ProcessEnd = "exited";
    let error: string | undefined;
    let sequence = 0;
    let bytes = 0;
    let closed = false;
    let escalation: NodeJS.Timeout | undefined;

    const kill = (signal: NodeJS.Signals) => {
      if (child.pid === undefined) return;
      try {
        if (process.platform !== "win32") process.kill(-child.pid, signal);
        else child.kill(signal);
      } catch (caught) {
        if ((caught as NodeJS.ErrnoException).code !== "ESRCH") error ??= String(caught);
      }
    };
    const stop = (reason: ProcessEnd) => {
      if (end !== "exited") return;
      end = reason;
      if (closed) return;
      kill("SIGTERM");
      escalation = setTimeout(() => kill("SIGKILL"), 250);
      escalation.unref();
    };
    const emit = (stream: "stdout" | "stderr", text: string) => {
      if (!text) return;
      chunks[stream].push(text);
      try { options.onOutput?.(Object.freeze({ sequence: sequence++, stream, text })); }
      catch (caught) { error = String(caught); stop("consumer-error"); }
    };
    for (const stream of ["stdout", "stderr"] as const) {
      child[stream].on("data", (chunk: Buffer) => {
        const remaining = Math.max(0, maxOutputBytes - bytes);
        bytes += chunk.byteLength;
        emit(stream, decoders[stream].write(chunk.subarray(0, remaining)));
        if (bytes > maxOutputBytes) stop("output-limit");
      });
    }
    const abort = () => stop("cancelled");
    options.signal?.addEventListener("abort", abort, { once: true });
    if (options.signal?.aborted) abort();
    const deadline = setTimeout(() => stop("timed-out"), timeoutMs);
    deadline.unref();
    child.on("error", (caught) => { error = caught.message; if (end === "exited") end = "spawn-error"; });
    child.on("close", (code, signal) => {
      // A terminating parent may exit before descendants that ignore SIGTERM.
      if (end !== "exited" && end !== "spawn-error") kill("SIGKILL");
      closed = true;
      clearTimeout(deadline);
      clearTimeout(escalation);
      options.signal?.removeEventListener("abort", abort);
      emit("stdout", decoders.stdout.end());
      emit("stderr", decoders.stderr.end());
      resolve(Object.freeze({ end, code, signal, stdout: chunks.stdout.join(""), stderr: chunks.stderr.join(""),
        ...(error === undefined ? {} : { error }) }));
    });
  });
}
