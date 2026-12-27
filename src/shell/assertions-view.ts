import type { AssertionCheck, AssertionDeclaration } from "../sessions/contract.ts";
import type { RunView } from "../workspace/workspace.ts";

export function checkSummary(check: AssertionCheck): string {
  const outcomes = { complete: "Check complete within bounds", "no-assertions": "No assertions selected", inconclusive: "Check inconclusive", cancelled: "Check cancelled", "timed-out": "Check time limit reached", "output-limit": "Check output limit reached", "tool-error": "Check failed", "protocol-error": "Check incomplete or unrecognized", killed: "Check killed" };
  const feasibility = check.feasibility === "feasible" ? "model feasibility established" : check.feasibility === "infeasible" ? "no feasible model within these bounds · no-counterexample results are vacuous" : "model feasibility not established";
  const bound = check.bounds;
  return `${outcomes[check.outcome]} · ${feasibility} · bounds ${check.boundsRevision}${bound ? ` · scope ${bound.defaultScope}${bound.traceLength === undefined ? "" : ` · max trace length ${bound.traceLength ?? "unknown"}`}` : " · effective values unavailable"}`;
}

interface Actions {
  witness: (run: RunView, ordinal: number, view: "text" | "graph") => void;
  source: (run: RunView, declaration: AssertionDeclaration) => void;
}
// [impl->req~assertion-dock~1]
export class AssertionsPanel {
  readonly element = document.createElement("div");
  #run: RunView;
  #selected = -1;
  #follow = true;
  #page = 0;
  #key = "";
  readonly #actions: Actions;
  constructor(run: RunView, actions: Actions) {
    this.#run = run; this.#actions = actions; this.element.className = "assertions-panel";
    this.element.innerHTML = `<div class="assertions-tools"><label>Retained check <select class="assertion-check" aria-label="Retained assertion check"></select></label><span class="spacer"></span><button class="assertions-previous">Previous</button><span class="assertions-page"></span><button class="assertions-next">Next page</button></div><p class="assertions-target"></p><p class="assertions-summary" role="status"></p><div class="assertions-scroll"><table class="assertions-table"><thead><tr><th>Assertion · captured source</th><th>Outcome</th><th>Witness</th></tr></thead><tbody></tbody></table></div>`;
    this.get<HTMLSelectElement>(".assertion-check").onchange = event => { this.#selected = Number((event.target as HTMLSelectElement).value); this.#follow = false; this.#page = 0; this.render(); };
    this.get<HTMLButtonElement>(".assertions-previous").onclick = () => { this.#page--; this.render(); };
    this.get<HTMLButtonElement>(".assertions-next").onclick = () => { this.#page++; this.render(); };
    this.render();
  }
  private get<T extends HTMLElement = HTMLElement>(selector: string): T { return this.element.querySelector<T>(selector)!; }
  followLatest(): void { this.#follow = true; this.#page = 0; this.render(); }
  update(run: RunView): void {
    if (run.ticket.operationId !== this.#run.ticket.operationId) throw new Error("Assertion view belongs to another run");
    this.#run = run; this.render();
  }
  private render(): void {
    const checks = this.#run.session?.checks ?? [], snapshot = this.#run.session?.snapshot;
    if (this.#follow) this.#selected = checks.length - 1;
    const check = checks[this.#selected];
    const chooser = this.get<HTMLSelectElement>(".assertion-check");
    if (chooser.options.length !== checks.length) {
      chooser.replaceChildren();
      checks.forEach((item, index) => { const option = document.createElement("option"); option.value = String(index); option.textContent = `${index + 1} · ${item.line === null ? "all assertions" : `line ${item.line}`} · bounds ${item.boundsRevision}`; chooser.append(option); });
    }
    chooser.value = String(this.#selected); chooser.disabled = !checks.length;
    const backend = snapshot?.generation.backend;
    this.get(".assertions-target").textContent = backend === "z3" ? "Z3 line selection uses the assertion's starting line in the combined model, including imports. Source locations below use each original file."
      : "Choco/Alloy line selection includes every assertion spanning that local line, possibly in several imported files. Blank or non-positive means all assertions.";
    const running = snapshot?.request.action.kind === "check" && snapshot.request.status === "running";
    this.get(".assertions-summary").textContent = `${running ? "Checking the loaded model… Earlier checks remain available. " : ""}${check ? checkSummary(check) + (check.message ? ` · ${check.message}` : "") : "Use Check all or enter a native line above. Results belong to this loaded source and its current bounds."}`;
    const total = check?.results.length ?? 0;
    this.#page = Math.max(0, Math.min(this.#page, Math.ceil(total / 50) - 1));
    this.get<HTMLButtonElement>(".assertions-previous").disabled = this.#page === 0;
    this.get<HTMLButtonElement>(".assertions-next").disabled = (this.#page + 1) * 50 >= total;
    this.get(".assertions-page").textContent = total ? `${this.#page * 50 + 1}–${Math.min(total, (this.#page + 1) * 50)} of ${total}` : "0 assertions";
    const key = `${this.#selected}:${this.#page}:${checks.length}`; if (key === this.#key) return; this.#key = key;
    const rows = this.get("tbody"); rows.replaceChildren();
    for (const result of check?.results.slice(this.#page * 50, (this.#page + 1) * 50) ?? []) {
      const row = document.createElement("tr"), name = document.createElement("th"), status = document.createElement("td"), witness = document.createElement("td");
      const expression = document.createElement("pre"), link = document.createElement("button"), a = result.declaration;
      name.scope = "row"; expression.textContent = a.expression;
      link.textContent = `${a.file}:${a.line}:${a.column}${check!.selection === "combined-model-start" ? ` · combined line ${a.modelLine}` : ""}`;
      link.onclick = () => this.#actions.source(this.#run, a); name.append(expression, link);
      status.textContent = ({ "no-counterexample": check!.feasibility === "infeasible" ? "No counterexample · vacuous" : "No counterexample within bounds", counterexample: "Counterexample", undefined: "Undefined", unreported: "Not reported" })[result.status];
      row.dataset.assertionStatus = result.status;
      if (result.witnessOrdinal !== null) for (const view of ["text", "graph"] as const) {
        const button = document.createElement("button"); button.textContent = view === "text" ? "Text" : "Graph";
        button.setAttribute("aria-label", `${view === "text" ? "Text" : "Graph"} witness for ${a.file}:${a.line}:${a.column}`);
        button.onclick = () => this.#actions.witness(this.#run, result.witnessOrdinal!, view); witness.append(button);
      } else witness.textContent = result.status === "counterexample" || result.status === "undefined" ? "Unavailable · see Output" : "—";
      row.append(name, status, witness); rows.append(row);
    }
  }
}
