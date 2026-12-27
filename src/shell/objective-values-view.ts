import { objectiveValue } from "../results/objectives.ts";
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
  constructor(matrix: MatrixPanel, run: RunView, overlay: (title: string) => HTMLElement) {
    this.matrix = matrix; this.#run = run; this.#overlay = overlay;
    this.element.className = "objective-values-panel";
    this.element.innerHTML = `<h3>Captured objective values</h3><p>Exact values from retained records, including filtered-out and removed variants. Inspect a value for its source and provenance; these calculations do not run a solver.</p><div class="objective-values-scroll" tabindex="0" aria-label="Exact objective values"><table class="matrix-table objective-values"><thead></thead><tbody></tbody></table></div><div class="objective-values-paging"><button class="objective-previous">Previous variants</button><label>Page <input class="objective-page" type="number" min="1" value="1" aria-label="Objective values page"></label><span class="objective-page-count"></span><button class="objective-next">Next variants</button></div>`;
    this.get<HTMLButtonElement>(".objective-previous").onclick = () => { this.#page--; this.render(); };
    this.get<HTMLButtonElement>(".objective-next").onclick = () => { this.#page++; this.render(); };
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
  private render(): void {
    const data = this.matrix.model.dataset, goals = analysisContext(this.#run)?.declarations.objectives ?? [];
    this.#page = Math.max(0, Math.min(this.#page, Math.ceil(data.records.length / 50) - 1));
    const key = `${data.records.length}:${this.#page}:${JSON.stringify(goals)}`; if (key === this.#rendered) return; this.#rendered = key;
    const viewport = this.get(".objective-values-scroll"), top = viewport.scrollTop, left = viewport.scrollLeft;
    const header = make("tr"), first = make("th", "Retained variant"); first.scope = "col"; header.append(first);
    for (const goal of goals) { const th = make("th", `${goal.index + 1} · ${goal.direction === "min" ? "Minimize" : "Maximize"}`); th.scope = "col"; th.title = goal.source; header.append(th); }
    this.get("thead").replaceChildren(header); const rows = document.createDocumentFragment();
    for (const variant of data.records.slice(this.#page * 50, (this.#page + 1) * 50)) {
      const tr = make("tr"), th = make("th", `Variant ${variant.ordinal}`); th.scope = "row"; tr.dataset.variant = variant.id; tr.append(th);
      for (const goal of goals) {
        const value = objectiveValue(data, variant, goal), td = make("td"), inspect = make("button", value.kind === "number" ? value.text : "Unavailable");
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
