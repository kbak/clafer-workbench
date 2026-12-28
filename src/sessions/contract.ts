import type { ScopeTransfer } from "./scope-transfer.ts";
import type { Backend, RawOutput, RunIdentity, SolutionRecord, SolverSettings, SourceClosure, SourceDocument } from "../toolchain/contract.ts";

export type ResolvedBackend = Exclude<Backend, "auto">;
export interface DeclarationShape {
  readonly parent: string | null;
  readonly super: string | null;
  readonly cardinality: { readonly min: number; readonly max: number };
  readonly groupCardinality: { readonly min: number; readonly max: number; readonly keyword: boolean };
  /** Own reference, before inheritance. Targets are native declaration UIDs. */
  readonly reference: { readonly primitive: string | null; readonly targets: readonly string[]; readonly set: boolean } | null;
  /** Annotation emitted by the pinned native JSON generator, which may omit inherited/union references. */
  readonly wireReference: string | null;
}
export interface Declaration {
  readonly uid: string;
  /** Native semantic containment, preserving individual name segments. */
  readonly path: readonly string[];
  readonly abstract: boolean;
  /** Scope-only clients can omit shape; result interpretation requires it. */
  readonly shape?: DeclarationShape;
}
export interface AssertionDeclaration {
  readonly index: number;
  readonly file: string;
  readonly line: number;
  readonly column: number;
  readonly endLine: number;
  readonly modelLine: number;
  readonly expression: string;
  /** Exact native Choco/Alloy diagnostic label, including multiline syntax. */
  readonly nativeLabel: string;
}
export type ObjectiveProjection =
  | { readonly kind: "constant"; readonly type: "int" | "decimal" | "double"; readonly text: string }
  | { readonly kind: "constant"; readonly type: "bv"; readonly width: number; readonly text: string }
  | { readonly kind: "name"; readonly uid: string }
  | { readonly kind: "root" | "empty" }
  | { readonly kind: "join"; readonly left: ObjectiveProjection; readonly uid: string }
  | { readonly kind: "reference" | "parent" | "cardinality" | "sum" | "product" | "negate" | "min" | "max" | "not"; readonly argument: ObjectiveProjection }
  | { readonly kind: "quantify"; readonly quantifier: "some" | "no" | "lone" | "one"; readonly argument: ObjectiveProjection }
  | { readonly kind: "conditional"; readonly condition: ObjectiveProjection; readonly then: ObjectiveProjection; readonly otherwise: ObjectiveProjection }
  | { readonly kind: "union" | "difference" | "intersection" | "add" | "subtract" | "multiply" | "divide" | "modulo" | "and" | "or" | "implies" | "iff" | "xor" | "eq" | "ne" | "in" | "not-in" | "lt" | "le" | "gt" | "ge"; readonly arguments: readonly ObjectiveProjection[] }
  | { readonly kind: "unavailable"; readonly reason: string };
export interface ObjectiveDeclaration {
  readonly projection?: ObjectiveProjection;
  readonly index: number;
  readonly direction: "min" | "max";
  readonly source: string;
  readonly expression: string;
  readonly file: string;
  readonly line: number;
}
export interface DeclarationMetadata {
  readonly objectives?: readonly ObjectiveDeclaration[];
  /** Undefined means unavailable; an empty catalogue means no native assertions. */
  readonly assertions?: readonly AssertionDeclaration[];
  /** Escaped Alloy commands may restrict enumeration independently of assertion feasibility. */
  readonly alloyEscapes?: boolean;
  /** Temporal classification from the native frontend, not source text matching. */
  readonly temporal?: boolean;
  /** Native Alloy translated-model capability; null when translation is unavailable. */
  readonly alloyTemporal?: boolean | null;
  /** Native model option, before an explicit launch/runtime override. */
  readonly traceLength?: number | null;
  /** The compiler objective metadata attribute UIDs, without presentation heuristics. */
  readonly qualityAttributes?: readonly string[];
  readonly declarations: readonly Declaration[];
  readonly error: string | null;
}
export interface EffectiveBounds {
  /** Present only for temporal sessions; null means the acknowledged bound is unavailable. */
  readonly traceLength?: number | null;
  readonly defaultScope: number;
  readonly named: Readonly<Record<string, number>>;
  /** Choco reports its upper bound; an unreported lower endpoint stays unknown. */
  readonly integers: { readonly max: number; readonly min: number | null; readonly bitwidth: number | null } | null;
}
export interface TraceTarget {
  readonly ordinal: number;
  readonly boundsRevision: number;
  readonly states: number;
  readonly loop: number;
}
export type SessionAction =
  | { readonly kind: "optimize" }
  | { readonly kind: "clafer-model" }
  | { readonly kind: "check"; readonly line: number | null }
  | { readonly kind: "fork"; readonly state: number; readonly ordinal: number; readonly boundsRevision: number }
  | { readonly kind: "next-configuration"; readonly ordinal: number; readonly boundsRevision: number }
  | { readonly kind: "trace-length"; readonly value: number }
  | { readonly kind: "next"; readonly count: number }
  | { readonly kind: "bounds" }
  | { readonly kind: "default-scope"; readonly value: number }
  | { readonly kind: "increment-global"; readonly delta: number }
  | { readonly kind: "named-scope"; readonly uid: string; readonly value: number }
  | { readonly kind: "increment-scope"; readonly uid: string; readonly delta: number }
  | { readonly kind: "max-int"; readonly value: number }
  | { readonly kind: "stop" | "quit" | "kill" };
export type SessionSearchOutcome = "instances" | "exhausted" | "infeasible-within-bounds" | "inconclusive" |
  "no-fork-alternative" | "no-other-configuration" | "cancelled" | "timed-out" | "output-limit" | "tool-error" | "protocol-error" | "killed";
export type AssertionStatus = "no-counterexample" | "counterexample" | "undefined" | "unreported";
export interface AssertionCheck {
  readonly requestId: string;
  readonly line: number | null;
  readonly selection: "file-local-spans" | "combined-model-start";
  readonly boundsRevision: number;
  readonly bounds: EffectiveBounds | null;
  readonly outcome: "complete" | "no-assertions" | "inconclusive" | "cancelled" | "timed-out" | "output-limit" | "tool-error" | "protocol-error" | "killed";
  readonly feasibility: "feasible" | "infeasible" | "unknown";
  readonly message: string | null;
  readonly results: readonly { readonly declaration: AssertionDeclaration; readonly status: AssertionStatus; readonly witnessOrdinal: number | null }[];
}
export interface RuntimeModelReport {
  readonly requestId: string;
  readonly boundsRevision: number;
  readonly bounds: EffectiveBounds | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly outcome: "complete" | "cancelled" | "timed-out" | "output-limit" | "killed" | "tool-error" | "protocol-error";
  readonly message: string | null;
}
export interface SearchInterruption {
  readonly kind: "encoding-timeout" | "solver-timeout" | "solver-unknown" | "command-timeout" | "output-limit" | "cancelled" | "killed";
  readonly stage: "imports" | "startup" | "search" | "shutdown";
  readonly diagnostic?: string;
}
export interface OptimizationCacheStatus {
  readonly status: "checking" | "miss" | "hit" | "unavailable";
  readonly stored?: boolean;
  readonly message?: string;
  readonly origin?: { readonly identity: RunIdentity; readonly completedAt: number };
}
export interface SessionGeneration {
  readonly cache?: OptimizationCacheStatus;
  readonly interruption?: SearchInterruption | null;
  /** Loaded backend capability; native static reduction can differ from source classification. */
  readonly temporal?: boolean;
  readonly currentTrace?: TraceTarget | null;
  readonly id: string;
  readonly documentId: string;
  readonly revision: number;
  readonly entry: string;
  readonly requested: SolverSettings;
  readonly launch?: SolverSettings;
  readonly z3Domain?: "source" | "choco-range" | null;
  readonly identity: RunIdentity | null;
  readonly backend: ResolvedBackend | null;
  readonly declarations: DeclarationMetadata | null;
  readonly bounds: EffectiveBounds | null;
  readonly boundsRevision: number;
  readonly records: number;
  readonly epochRecords: number;
  readonly outcome: SessionSearchOutcome | null;
}
export interface SessionRequestState {
  readonly batch?: { readonly requested: number; readonly completed: number };
  readonly requestId: string;
  readonly action: SessionAction | { readonly kind: "start" };
  readonly status: "running" | "finished" | "failed" | "stopped";
  readonly message: string | null;
}
export interface SessionExit {
  readonly end: string;
  readonly code: number | null;
  readonly signal: string | null;
  readonly error?: string;
  readonly cleanupError?: string;
}
export interface SessionReload {
  readonly fromSessionId: string;
  readonly status: "preparing" | "committed" | "failed";
  readonly message: string | null;
  readonly report?: {
    readonly scopes: ScopeTransfer;
    readonly adjustments: readonly { readonly uid: string; readonly requested: number; readonly effective: number | null }[];
    readonly integerChange: { readonly previous: EffectiveBounds["integers"]; readonly effective: EffectiveBounds["integers"] } | null;
  };
}
export interface SessionSnapshot {
  readonly sessionId: string;
  readonly state: "starting" | "ready" | "busy" | "reloading" | "stopping" | "closing" | "closed";
  readonly generation: SessionGeneration;
  readonly reload?: SessionReload;
  readonly replacementId?: string;
  readonly exit: SessionExit | null;
  readonly request: SessionRequestState;
  readonly message: string | null;
  readonly cursor: number;
}
export type SessionEventPayload =
  | { readonly kind: "model-report"; readonly generationId: string; readonly identity: RunIdentity; readonly report: RuntimeModelReport }
  | { readonly kind: "assertions"; readonly generationId: string; readonly identity: RunIdentity; readonly check: AssertionCheck; readonly records: readonly SolutionRecord[] }
  | { readonly kind: "reload"; readonly generationId: string; readonly reload: SessionReload }
  | { readonly kind: "generation"; readonly generation: SessionGeneration; readonly source: SourceDocument }
  | { readonly kind: "imports"; readonly generationId: string; readonly closure: SourceClosure }
  | { readonly kind: "output"; readonly generationId: string; readonly identity: RunIdentity; readonly output: RawOutput }
  | { readonly kind: "solutions"; readonly generationId: string; readonly identity: RunIdentity; readonly boundsRevision: number;
      readonly bounds: EffectiveBounds | null; readonly records: readonly SolutionRecord[]; readonly outcome: SessionSearchOutcome }
  | { readonly kind: "bounds"; readonly generationId: string; readonly boundsRevision: number; readonly requested: SessionAction | null;
      readonly effective: EffectiveBounds | null; readonly message: string | null }
  | { readonly kind: "request"; readonly request: SessionRequestState }
  | { readonly kind: "closed"; readonly reason: string; readonly message: string | null; readonly exit: SessionExit | null };
export type SessionEvent = SessionEventPayload & { readonly cursor: number };
export interface SessionPoll {
  readonly snapshot: SessionSnapshot;
  readonly events: readonly SessionEvent[];
  /** Last event in this page; continue from here when more is true. */
  readonly cursor: number;
  readonly more: boolean;
}

export type SessionConnection = "connecting" | "connected" | "disconnected" | "lost";
export interface SessionRecord {
  readonly assertion?: { readonly requestId: string; readonly index: number };
  readonly record: SolutionRecord;
  readonly boundsRevision: number;
  readonly bounds: EffectiveBounds | null;
}
export interface SessionView {
  readonly modelReports?: readonly RuntimeModelReport[];
  readonly checks?: readonly AssertionCheck[];
  readonly closure: SourceClosure | null;
  readonly snapshot: SessionSnapshot | null;
  readonly connection: SessionConnection;
  readonly message: string | null;
  readonly cursor: number;
  readonly generationId: string | null;
  readonly records: readonly SessionRecord[];
}
