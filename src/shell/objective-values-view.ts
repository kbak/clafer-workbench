import type { ObjectiveValue } from "../results/objectives.ts";
import { importedOrigin, analysisContext } from "../results/analysis.ts";
import type { ObjectiveDeclaration } from "../sessions/contract.ts";
import type { ResultVariant } from "../results/store.ts";
import type { RunView } from "../workspace/workspace.ts";
import type { MatrixPanel } from "./matrix-view.ts";
const make = <K extends keyof HTMLElementTagNameMap>(tag: K, text?: string): HTMLElementTagNameMap[K] => { const node = document.createElement(tag); if (text !== undefined) node.textContent = text; return node; };
// [impl->req~objective-values~1]
export class ObjectiveValuesPanel {
  readonly element = make("section");
  readonly matrix: MatrixPanel;
  readonly #overlay: (title: string) => HTMLElement;
  #run: RunView;
  #page = 0;
  #rendered = "";
  #rangeRevision = -1;
  readonly #rangeInputs = new Map<number, { min: HTMLInputElement; max: HTMLInputElement }>();
  readonly #errors = new Map<number, string>();
  constructor(matrix: MatrixPanel, run: RunView, overlay: (title: string) => HTMLElement) {
    this.matrix = matrix; this.#run = run; this.#overlay = overlay;
    this.element.className = "objective-values-panel"; this.element.setAttribute("aria-label", "Objective ranges and retained values");
    this.element.innerHTML = `<div class="objective-filter-status"><span class="objective-filter-counts" role="status"></span><button class="objective-clear-ranges" aria-label="Clear objective ranges">Clear ranges</button><button class="objective-range-help">Range help</button></div><p class="objective-range-error" role="status"></p><div class="objective-values-scroll" tabindex="0" aria-label="Exact objective values"><table class="matrix-table objective-values"><thead></thead><tbody></tbody></table></div><div class="objective-values-paging"><button class="objective-previous">Previous variants</button><label>Page <input class="objective-page" type="number" min="1" value="1" aria-label="Objective values page"></label><span class="objective-page-count"></span><button class="objective-next">Next variants</button></div>`;
    this.get<HTMLButtonElement>(".objective-previous").onclick = () => { this.#page--; this.render(); };
    this.get<HTMLButtonElement>(".objective-next").onclick = () => { this.#page++; this.render(); };
    this.get<HTMLButtonElement>(".objective-range-help").onclick = () => {
      const body = this.#overlay("Objective range filters");
      body.append(make("p", "Min/max ranges filter matching variants. Blank uses the observed bound; placeholders show the exact bounds over all retained records. Unavailable values do not satisfy an active range. Invalid input leaves the last valid range applied."));
      body.append(make("p", "The table includes every retained variant, including filtered-out and removed ones. Range filters do not change selection or saved working/selected data. Clear ranges leaves feature/value and Variant ID filters in place; Matrix Reset filters clears all filter kinds."));
      body.append(make("p", "Inspect a value for its full source, exact input and provenance. Derived values do not certify the feasibility or optimality of imported records."));
    };
    this.get<HTMLButtonElement>(".objective-clear-ranges").onclick = () => { this.matrix.model.objectives.reset(); this.#rangeRevision = -1; this.matrix.refresh(); this.render(); };
    this.get<HTMLInputElement>(".objective-page").onchange = event => {
      const input = event.target as HTMLInputElement;
      if (input.validity.valid && Number.isSafeInteger(input.valueAsNumber)) this.#page = input.valueAsNumber - 1;
      this.#rendered = ""; this.render();
    };
  }
  private get<T extends HTMLElement = HTMLElement>(selector: string): T { return this.element.querySelector<T>(selector)!; }
  update(run: RunView): void { this.#run = run; this.matrix.update(run); this.render(); }
  private inspect(variant: ResultVariant, goal: ObjectiveDeclaration, value: ObjectiveValue): void {
    const host = this.#overlay(`Objective ${goal.index + 1} · variant ${variant.ordinal}`), imported = importedOrigin(this.#run, variant.ordinal);
    host.append(make("p", `${this.#run.ticket.slot} · captured revision ${this.#run.ticket.revision} · ${goal.direction === "max" ? "Maximize" : "Minimize"}`), make("pre", goal.source));
    host.append(make("p", value.kind === "number" ? `Exact objective value: ${value.text}` : `Value unavailable: ${value.reason}`));
    host.append(make("p", imported ? `${imported.name} · imported; feasibility and optimality not verified` : this.#run.session?.snapshot?.generation.cache?.origin ? "Derived from a cached native record; no new solver search" : "Derived from the captured native record; no new solver search"));
    if (!this.#run.matchesCurrentSource) host.append(make("p", "The editor contains newer changes; this value belongs to the captured model."));
    const pre = make("pre", variant.record.json); pre.setAttribute("aria-label", "Original objective input record"); host.append(pre);
  }
  // [impl->req~objective-ranges~1]
  private applyRange(index: number): void {
    const inputs = this.#rangeInputs.get(index)!, before = this.matrix.model.objectives.revision;
    try {
      this.matrix.model.objectives.setRange(index, { min: inputs.min.value, max: inputs.max.value });
      this.#rangeRevision = this.matrix.model.objectives.revision; this.#errors.delete(index);
      if (this.#rangeRevision !== before) this.matrix.refresh();
    } catch (error) { this.#errors.set(index, `${error instanceof Error ? error.message : String(error)}. Last valid range kept.`); }
    this.renderRanges();
  }
  private renderRanges(): void {
    const objectives = this.matrix.model.objectives, reset = this.#rangeRevision !== objectives.revision;
    if (reset) { this.#errors.clear(); this.#rangeRevision = objectives.revision; }
    for (const [index, inputs] of this.#rangeInputs) {
      const range = objectives.range(index), domain = objectives.domain(index);
      if (reset) { inputs.min.value = range.min; inputs.max.value = range.max; }
      inputs.min.placeholder = domain.min?.text ?? "Unavailable"; inputs.max.placeholder = domain.max?.text ?? "Unavailable";
      for (const input of [inputs.min, inputs.max]) input.setAttribute("aria-invalid", String(this.#errors.has(index)));
      inputs.min.title = `Observed minimum: ${domain.min?.text ?? "unavailable"}; ${domain.unavailable} retained values unavailable`;
      inputs.max.title = `Observed maximum: ${domain.max?.text ?? "unavailable"}; ${domain.unavailable} retained values unavailable`;
    }
    const snapshot = this.matrix.model.snapshot();
    this.get(".objective-filter-counts").textContent = `${snapshot.matching.length} matching / ${snapshot.working} working · table includes all ${snapshot.retained} retained`;
    const errors = [...this.#errors].map(([index, error]) => `Objective ${index + 1}: ${error}`).join("; ");
    const error = this.get(".objective-range-error"); error.textContent = errors; error.title = errors;
    this.get<HTMLButtonElement>(".objective-clear-ranges").disabled = !objectives.active().length && !this.#errors.size;
  }
  private render(): void {
    const data = this.matrix.model.dataset, goals = analysisContext(this.#run)?.declarations.objectives ?? [];
    this.#page = Math.max(0, Math.min(this.#page, Math.ceil(data.records.length / 50) - 1));
    const key = `${data.records.length}:${this.#page}:${JSON.stringify(goals)}`; if (key === this.#rendered) { this.renderRanges(); return; } this.#rendered = key;
    const viewport = this.get(".objective-values-scroll"), top = viewport.scrollTop, left = viewport.scrollLeft;
    if (!this.get("thead").children.length) {
      const header = make("tr"), first = make("th", "Retained variant"); first.scope = "col"; header.append(first);
      for (const goal of goals) {
        const th = make("th"), heading = make("div", `${goal.index + 1} · ${goal.direction === "min" ? "Minimize" : "Maximize"}`); th.scope = "col"; heading.title = goal.source;
        const expression = make("code", goal.expression); expression.className = "objective-expression"; expression.title = goal.source;
        th.append(heading, expression);
        const inputs = {} as { min: HTMLInputElement; max: HTMLInputElement };
        for (const bound of ["min", "max"] as const) {
          const label = make("label", bound === "min" ? "Min " : "Max "), input = make("input"); input.type = "text"; input.className = `objective-${bound}`;
          input.setAttribute("aria-label", `Objective ${goal.index + 1} ${bound === "min" ? "minimum" : "maximum"}`); input.oninput = () => this.applyRange(goal.index);
          inputs[bound] = input; label.append(input); th.append(label);
        }
        this.#rangeInputs.set(goal.index, inputs); header.append(th);
      }
      this.get("thead").replaceChildren(header);
    }
    this.renderRanges(); const rows = document.createDocumentFragment();
    for (const variant of data.records.slice(this.#page * 50, (this.#page + 1) * 50)) {
      const tr = make("tr"), th = make("th", `Variant ${variant.ordinal}`); th.scope = "row"; tr.dataset.variant = variant.id; tr.append(th);
      for (const goal of goals) {
        const value = this.matrix.model.objectives.value(variant, goal.index), td = make("td"), inspect = make("button", value.kind === "number" ? value.text : "Unavailable");
        inspect.type = "button"; inspect.title = value.kind === "number" ? value.text : value.reason;
        inspect.setAttribute("aria-label", `Inspect objective ${goal.index + 1}, variant ${variant.ordinal}`); inspect.onclick = () => this.inspect(variant, goal, value); td.append(inspect); tr.append(td);
      }
      rows.append(tr);
    }
    if (!data.records.length) { const tr = make("tr"), cell = make("td", "No retained instances yet."); cell.colSpan = goals.length + 1; tr.append(cell); rows.append(tr); }
    this.get("tbody").replaceChildren(rows);
    const page = this.get<HTMLInputElement>(".objective-page"); page.value = String(this.#page + 1); page.max = String(Math.max(1, Math.ceil(data.records.length / 50)));
    this.get(".objective-page-count").textContent = `/ ${page.max} · ${data.records.length} retained`;
    this.get<HTMLButtonElement>(".objective-previous").disabled = this.#page === 0;
    this.get<HTMLButtonElement>(".objective-next").disabled = (this.#page + 1) * 50 >= data.records.length;
    viewport.scrollTop = top; viewport.scrollLeft = left;
  }
}
