import { interruptionSummary } from "../sessions/interruption.ts";
import { analysisContext } from "../results/analysis.ts";
import { objectiveProjectionDiagnostic } from "../results/objectives.ts";
import { ResultSchema } from "../results/schema.ts";
import type { RunView } from "../workspace/workspace.ts";

// [impl->req~optimization-session~1]
export function optimizationSummary(run: RunView): string {
  // [impl->req~model-data~1]
  const imported = run.imported?.reduce((sum, batch) => sum + batch.records.length, 0) ?? 0;
  if (run.savedRun) {
    const prov = run.savedRun;
    return `Saved run (${prov.membership} · ${prov.backend ?? "model-only"} · ${prov.outcome}) · ${imported} restored · not re-verified by a solver`;
  }
  if (run.result?.kind === "load-model") {
    const loaded = run.result.value;
    if (loaded.status !== "loaded") return `Model loading ${loaded.status}${loaded.message ? ` · ${loaded.message}` : ""} · previous analysis retained`;
    return `Model loaded · no solver run · ${imported} imported${imported ? " (feasibility and optimality not verified)" : " · Add instances to analyze saved data"}`;
  }
  if (imported) return `Mixed analysis · ${run.session?.records.length ?? 0} solver records · ${imported} imported · combined set is not a certified front`;
  const session = run.session!, s = session.snapshot;
  if (!s) return "Preparing optimization…";
  const outcome = s.generation.outcome, cache = s.generation.cache;
  const objectives = s.generation.declarations?.objectives;
  const noun = objectives?.length ? "Pareto front" : objectives ? "feasible-instance search" : "search";
  let status: string;
  if (s.state === "closed" && session.records.length < s.generation.records) status = "Receiving retained results…";
  else if (outcome === "exhausted") status = `Complete ${noun} within these bounds`;
  else if (outcome === "infeasible-within-bounds") status = "No feasible instance within these bounds";
  else if (s.state === "starting") status = cache?.status === "checking" ? "Checking captured model and cache…" : "Preparing model and searching for the first point…";
  else if (s.state === "busy") status = `Searching ${noun} · incomplete`;
  else if (s.state === "stopping") status = "Stopping after the current search · incomplete";
  else if (s.state === "closing") status = "Closing optimizer · incomplete";
  else if (s.state === "ready") status = `Partial ${noun} · Continue available`;
  else status = `Incomplete ${noun}`;
  const causes: Record<string, string> = { "timed-out": "Time limit reached", "output-limit": "Output limit reached", "tool-error": "Solver failed", "protocol-error": "Unrecognized solver result", inconclusive: "Inconclusive search", killed: "Killed", cancelled: "Cancelled" };
  const cause = interruptionSummary(s.generation.interruption) ?? causes[outcome ?? ""] ?? causes[s.exit?.end ?? ""];
  const cacheLabel = cache?.status === "hit" ? "Cached result · " : cache?.status === "miss" ? "Fresh result · cache miss · " : cache?.status === "unavailable" ? "Cache unavailable · " : "";
  return `${cacheLabel}${status} · ${session.records.length} retained${cause ? ` · ${cause}` : ""}${s.message || session.message ? ` · ${s.message ?? session.message}` : ""}`;
}

const objectiveViews = new WeakMap<HTMLElement, { key: string; summary: HTMLElement }>();

// [impl->req~optimization-session~1]
export function renderObjectives(host: HTMLElement, run: RunView | undefined, values?: HTMLElement): void {
  const metadata = run ? analysisContext(run)?.declarations : null;
  const key = JSON.stringify([run?.ticket.operationId, metadata?.error, metadata?.objectives]);
  const previous = objectiveViews.get(host);
  const summaryText = run && (run.session || run.result?.kind === "load-model") ? optimizationSummary(run) : "Load or optimize a static model to inspect its captured objectives.";
  // Keep open expression details and reading position while more points arrive.
  if (previous?.key === key && previous.summary.parentElement === host) { previous.summary.textContent = summaryText; if (values && values.parentElement !== host) previous.summary.after(values); return; }
  host.replaceChildren();
  const summary = document.createElement("p"); summary.className = "result-summary"; summary.textContent = summaryText;
  host.append(summary); objectiveViews.set(host, { key, summary });
  if (!metadata?.objectives) { const p = document.createElement("p"); p.textContent = metadata?.error ?? "Objective definitions are not available yet."; host.append(p); return; }
  if (!metadata.objectives.length) { const p = document.createElement("p"); p.textContent = "This model has no objectives; no Pareto preference is inferred. Imported instances are not solver-verified."; host.append(p); return; }
  if (values) host.append(values);
  let schema: ResultSchema | undefined;
  try { if (metadata.error === null) schema = new ResultSchema(metadata.declarations); } catch { /* Schema errors are already reported on matrix/results. */ }
  const list = document.createElement("ol"); list.className = "objective-list";
  for (const goal of metadata.objectives) {
    const item = document.createElement("li"), heading = document.createElement("h3"), pre = document.createElement("pre"), location = document.createElement("p"), details = document.createElement("details"), label = document.createElement("summary"), resolved = document.createElement("pre");
    heading.textContent = goal.direction === "min" ? "Minimize" : "Maximize"; pre.textContent = goal.source;
    location.textContent = `${goal.file}:${goal.line} · captured revision ${run!.ticket.revision}`; location.className = "muted";
    label.textContent = "Resolved native expression"; resolved.textContent = goal.expression; details.append(label, resolved);
    item.append(heading, pre, location);
    const diagnostic = objectiveProjectionDiagnostic(goal.projection, schema);
    if (diagnostic) {
      const note = document.createElement("p"); note.className = "muted"; note.textContent = `Objective value unavailable: ${diagnostic}`; item.append(note);
    }
    item.append(details); list.append(item);
  }
  host.append(list);
}
