import { AnalysisSelection } from "../results/selection.ts";
import type { AnalysisChange } from "../results/selection.ts";
import { analysisContext, analysisDataset, analysisRecords, importedOrigin } from "../results/analysis.ts";
import type { RunView } from "../workspace/workspace.ts";
import type { SolutionRecord } from "../toolchain/contract.ts";
import type { ExportMembership } from "../results/saved-run.ts";
import { ResultDataset } from "../results/store.ts";
import type { ResultNode, ResultVariant } from "../results/store.ts";
import { featureConstraints } from "../results/constraints.ts";
import { MatrixModel, MATRIX_COLUMNS, MATRIX_ROWS, valueText } from "../results/matrix.ts";
import type { Choice, MatrixRow, RowFilter, SortDirection, FilterTransfer } from "../results/matrix.ts";

interface MatrixActions {
  readonly overlay: (title: string) => HTMLElement;
  readonly download: (text: string, name: string, type?: string) => void;
  readonly notify: (text: string) => void;
  readonly savedRun?: (run: RunView, membership: ExportMembership, records: readonly SolutionRecord[]) => string;
}
const make = <K extends keyof HTMLElementTagNameMap>(tag: K, text?: string): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag); if (text !== undefined) node.textContent = text; return node;
};
function action(label: string, onClick: () => void, focus?: string): HTMLButtonElement {
  const node = make("button", label); node.type = "button"; node.onclick = onClick;
  if (focus) node.dataset.matrixFocus = focus; return node;
}
function choice(value: Choice, label: string, changed: (value: Choice) => void): HTMLSelectElement {
  const select = make("select"); select.setAttribute("aria-label", label);
  for (const [key, text] of [["any", "Any"], ["require", "Require"], ["exclude", "Exclude"]]) {
    const option = make("option", text); option.value = key!; select.append(option);
  }
  select.value = value; select.onchange = () => changed(select.value as Choice); return select;
}
function paragraph(host: HTMLElement, label: string, value: string): void {
  const item = make("p"), strong = make("strong", `${label}: `), text = make("span", value);
  item.append(strong, text); host.append(item);
}
export const matrixDataset = analysisDataset;

// [impl->req~matrix-dock~1]
// [impl->req~matrix-rows~1]
// [impl->req~matrix-filters~1]
// [impl->req~saved-results~1]
export class MatrixPanel {
  readonly element = make("div");
  readonly model: MatrixModel;
  readonly selection: AnalysisSelection | null;
  readonly #actions: MatrixActions;
  #run: RunView;
  #rendered = -1;
  #error = "";
  #hovered: string | null = null;
  constructor(run: RunView, dataset: ResultDataset, actions: MatrixActions) {
    this.#run = run; this.#actions = actions; this.model = new MatrixModel(dataset, run.ticket.tool === "optimize" ? analysisContext(run)?.declarations.objectives : []);
    this.selection = run.ticket.tool === "optimize" ? new AnalysisSelection(this.model) : null;
    this.element.className = "matrix-panel";
    this.element.innerHTML = `<div class="matrix-tools">
<label class="matrix-search-label">Find <input class="matrix-search" type="search" placeholder="Feature, path or value" aria-label="Find matrix features" title="Names, paths, UIDs or matching cell values; separate alternatives with spaces or commas"></label>
<button class="matrix-expand" title="Expand all known rows; recursive branches reveal further levels on demand">Expand</button><button class="matrix-collapse">Collapse</button>
<button class="matrix-distinct" aria-pressed="false" title="Dim uniform rows across all matching variants">Distinct</button><button class="matrix-reset">Reset filters</button>
<label class="matrix-qualities"><input type="checkbox" checked>Nested qualities</label>
<label class="matrix-state" hidden>State <select aria-label="Matrix trace state"></select></label>
<button class="matrix-constraints" hidden>Constraints…</button><button class="matrix-undo" hidden>Undo removal</button><button class="matrix-save" title="Save every working variant, including filtered-out ones, as original native JSON records">Save working</button><button class="matrix-export" title="Export all retained, working, matching or selected records as native .data or a paired saved run">Export…</button></div>
<div class="matrix-selection" hidden><button class="matrix-select-matching">Select matching</button><button class="matrix-clear-selection">Clear selection</button><span class="matrix-selected-count" role="status"></span></div>
<div class="matrix-meta"><span class="matrix-counts" role="status"></span><span class="matrix-objective-filters"></span><div class="matrix-filters" aria-label="Active matrix filters"></div></div>
<div class="matrix-reload" hidden></div>
<p class="matrix-warning" role="status" hidden></p>
<div class="matrix-scroll" tabindex="0" aria-label="Feature and quality matrix"><table class="matrix-table"><thead></thead><tbody></tbody></table></div>
<div class="matrix-paging"><button class="matrix-row-previous" aria-label="Previous feature rows">‹ Rows</button><span class="matrix-row-page"></span><button class="matrix-row-next" aria-label="Next feature rows">Rows ›</button>
<span class="spacer"></span><button class="matrix-previous" aria-label="Previous variants">‹ Variants</button><label>Page <input class="matrix-page" type="number" min="1" value="1" aria-label="Variant page"></label><span class="matrix-page-count"></span><button class="matrix-next" aria-label="Next variants">Variants ›</button></div>`;
    this.get<HTMLInputElement>(".matrix-search").oninput = event => { this.model.search((event.target as HTMLInputElement).value); this.render(); };
    this.get<HTMLButtonElement>(".matrix-expand").onclick = () => { this.model.expandAll(); this.render(); };
    this.get<HTMLButtonElement>(".matrix-collapse").onclick = () => { this.model.collapseAll(); this.render(); };
    this.get<HTMLButtonElement>(".matrix-distinct").onclick = () => { this.model.showDistinct(!this.model.distinct); this.render(); };
    this.get<HTMLButtonElement>(".matrix-reset").onclick = () => { this.model.resetFilters(); this.render(); };
    this.get<HTMLInputElement>(".matrix-qualities input").onchange = event => { this.model.showQualities((event.target as HTMLInputElement).checked); this.render(); };
    this.get<HTMLSelectElement>(".matrix-state select").onchange = event => { this.model.selectState(Number((event.target as HTMLSelectElement).value)); this.render(); };
    this.get<HTMLButtonElement>(".matrix-constraints").hidden = run.ticket.tool !== "configure";
    this.get<HTMLButtonElement>(".matrix-constraints").onclick = () => this.inspectConstraints();
    this.get<HTMLButtonElement>(".matrix-undo").onclick = () => { this.model.undo(); this.render(); };
    this.get<HTMLButtonElement>(".matrix-save").onclick = () => {
      const name = this.#run.source.entry.split("/").at(-1)!.replace(/\.cfr$/u, "") + ".working.data";
      this.#actions.download(this.model.exportWorking(), name, "text/plain;charset=utf-8");
      this.#actions.notify(`Saved ${this.model.dataset.working().length} working variants from ${this.#run.ticket.slot}, revision ${this.#run.ticket.revision}.`);
    };
    this.get<HTMLButtonElement>(".matrix-export").onclick = () => this.inspectExport();
    this.get<HTMLButtonElement>(".matrix-previous").onclick = () => { this.model.page(Math.max(0, this.model.snapshot().page - 1)); this.render(); };
    this.get<HTMLButtonElement>(".matrix-next").onclick = () => { this.model.page(this.model.snapshot().page + 1); this.render(); };
    this.get<HTMLInputElement>(".matrix-page").onchange = event => {
      const input = event.target as HTMLInputElement;
      if (input.validity.valid && Number.isSafeInteger(input.valueAsNumber)) this.model.page(input.valueAsNumber - 1);
      this.#rendered = -1; this.render();
    };
    this.get<HTMLButtonElement>(".matrix-row-previous").onclick = () => { this.model.rowPage(Math.max(0, this.model.snapshot().rowPage - 1)); this.render(); };
    this.get<HTMLButtonElement>(".matrix-row-next").onclick = () => { this.model.rowPage(this.model.snapshot().rowPage + 1); this.render(); };
    this.get(".matrix-selection").hidden = !this.selection;
    this.get<HTMLButtonElement>(".matrix-select-matching").onclick = () => this.selection?.selectMatching();
    this.get<HTMLButtonElement>(".matrix-clear-selection").onclick = () => this.selection?.clear();
    this.selection?.subscribe(change => this.paintSelection(change));
    this.update(run);
  }
  // [impl->req~configuration-reset~1]
  retainValueFilters(previous: MatrixPanel): void {
    const report = this.model.retainValueFilters(previous.model), status = this.get(".matrix-reload");
    status.hidden = false;
    status.replaceChildren(
      make("span", `Reload reset configurations, removals and feature choices. ${report.retained.length} value filters kept; ${report.omitted.length} omitted. `),
      action("Filter transfer details", () => this.inspectTransfer(report)),
    );
    this.render();
  }
  private inspectTransfer(report: FilterTransfer): void {
    const body = this.#actions.overlay("Value filters after reload");
    body.append(make("p", "Feature choices, working removals, Undo and matrix display/navigation reset. Compatible value/range filters remain active, including when no generated configuration matches."));
    for (const path of report.retained) body.append(make("p", `Kept: ${path}`));
    for (const item of report.omitted) body.append(make("p", `Omitted: ${item.path} — ${item.reason}. Review and reapply if appropriate.`));
  }
  private get<T extends HTMLElement = HTMLElement>(selector: string): T { return this.element.querySelector<T>(selector)!; }
  // [impl->req~configuration-batches~1]
  update(run: RunView): void {
    if (run.ticket.operationId !== this.#run.ticket.operationId) throw new Error("Matrix belongs to another run");
    this.#run = run;
    const records = analysisRecords(run);
    const offset = this.model.dataset.records.length;
    if (records.length > offset) {
      try {
        const context = analysisContext(run); if (!context) throw new Error("Captured model metadata is unavailable");
        this.model.dataset.append({ identity: context.identity, closureDigest: context.closure.digest }, records.slice(offset)); this.model.sync(); this.#error = "";
      } catch (error) { this.#error = `Matrix update rejected: ${error instanceof Error ? error.message : String(error)}. Raw Results and Output remain available.`; }
    }
    this.get(".matrix-warning").hidden = !this.#error; this.get(".matrix-warning").textContent = this.#error;
    this.render();
  }
  refresh(): void { this.render(); }
  private paintHover(next: string | null): void {
    if (this.#hovered === next) return;
    if (this.#hovered) for (const node of this.element.querySelectorAll<HTMLElement>(`[data-variant="${CSS.escape(this.#hovered)}"]`)) node.classList.remove("analysis-hovered");
    this.#hovered = next;
    if (this.#hovered) for (const node of this.element.querySelectorAll<HTMLElement>(`[data-variant="${CSS.escape(this.#hovered)}"]`)) node.classList.add("analysis-hovered");
  }
  private paintSelection(change: AnalysisChange = "selection"): void {
    const selection = this.selection;
    if (!selection) {
      const hovered = this.#hovered;
      this.#hovered = null;
      if (hovered) this.paintHover(hovered);
      return;
    }
    if (change === "hover") { this.paintHover(selection.hovered); return; }
    const count = selection.size;
    this.get(".matrix-selected-count").textContent = `${count} selected for Compare`;
    this.get<HTMLButtonElement>(".matrix-clear-selection").disabled = !count;
    this.#hovered = selection.hovered;
    for (const node of this.element.querySelectorAll<HTMLElement>("[data-variant]")) {
      node.classList.toggle("analysis-selected", selection.has(node.dataset.variant!));
      node.classList.toggle("analysis-hovered", this.#hovered === node.dataset.variant);
      const checkbox = node.querySelector<HTMLInputElement>(".variant-selection");
      if (checkbox) checkbox.checked = selection.has(node.dataset.variant!);
    }
  }
  private setHover(id: string | null): void {
    if (this.selection) this.selection.hover(id);
    else this.paintHover(id);
  }
  private linkHover(node: HTMLElement, id: string): void {
    node.onmouseenter = () => this.setHover(id);
    node.onmouseleave = () => this.setHover(null);
    node.addEventListener("focusin", () => this.setHover(id));
    node.addEventListener("focusout", event => { if (!node.contains(event.relatedTarget as Node)) this.setHover(null); });
  }
  private render(): void {
    if (this.#rendered === this.model.revision) return;
    if (!this.element.isConnected) { this.selection?.refresh(); return; }
    const snapshot = this.model.snapshot(); this.#rendered = this.model.revision;
    const viewport = this.get(".matrix-scroll"), top = viewport.scrollTop, left = viewport.scrollLeft;
    const focused = this.element.contains(document.activeElement) ? (document.activeElement as HTMLElement)?.dataset.matrixFocus : undefined;
    const counts = `${snapshot.matching.length} matching / ${snapshot.working} working · ${snapshot.retained} retained · ${snapshot.variants.length} on this page`;
    this.get(".matrix-counts").textContent = counts + (snapshot.missingStates ? ` · ${snapshot.missingStates} without state ${this.model.state}` : "");
    this.get(".matrix-counts").title = counts;
    const distinct = this.get<HTMLButtonElement>(".matrix-distinct"); distinct.setAttribute("aria-pressed", String(this.model.distinct)); distinct.textContent = this.model.distinct ? "Normal" : "Distinct";
    const activeFilters = this.model.activeFilters();
    this.get<HTMLButtonElement>(".matrix-reset").disabled = !activeFilters.length && !this.model.objectives.active().length && !this.model.variantRange.min && !this.model.variantRange.max;
    const choiceCount = activeFilters.filter(({ filter }) => filter.choice !== "any").length;
    this.get<HTMLButtonElement>(".matrix-constraints").textContent = choiceCount ? `Constraints (${choiceCount})…` : "Constraints…";
    const objectiveCount = this.model.objectives.active().length;
    const idRange = this.model.variantRange;
    this.get(".matrix-objective-filters").textContent = [objectiveCount ? `${objectiveCount} objective ranges active · edit in Objectives` : "", idRange.min || idRange.max ? `Variant ID range ${idRange.min || "observed min"}…${idRange.max || "observed max"} · edit in Parallel` : ""].filter(Boolean).join(" · ");
    this.get(".matrix-qualities").hidden = !this.model.hasQualities;
    const showStatePicker = this.model.temporal && !(this.#run.ticket.tool === "configure" && this.model.stateCount <= 1);
    this.get(".matrix-state").hidden = !showStatePicker;
    const states = this.get<HTMLSelectElement>(".matrix-state select");
    if (states.options.length !== this.model.stateCount) {
      states.replaceChildren(); for (let i = 0; i < this.model.stateCount; i++) { const option = make("option", String(i)); option.value = String(i); states.append(option); }
    }
    states.value = String(this.model.state);
    const undo = this.get<HTMLButtonElement>(".matrix-undo"); undo.hidden = this.#run.ticket.tool !== "configure" && !this.selection; undo.disabled = !this.model.dataset.canUndo;
    this.get<HTMLButtonElement>(".matrix-save").disabled = !snapshot.working;
    const chips = this.get(".matrix-filters"); chips.replaceChildren();
    for (const { row, filter } of activeFilters) {
      const summary = [filter.choice !== "any" ? filter.choice : "", filter.pattern ? `/${filter.pattern}/` : "", filter.min || filter.max ? `${filter.min || "−∞"}…${filter.max || "∞"}` : ""].filter(Boolean).join(" · ");
      const chip = action(`${row.names.join("/")}: ${summary}`, () => this.inspectFilter(row), `chip:${row.key}`);
      chip.title = chip.textContent!; chips.append(chip);
    }
    const head = this.get<HTMLTableSectionElement>("thead"), header = make("tr"), first = make("th", "Model / variants");
    first.scope = "col"; header.append(first);
    for (const variant of snapshot.variants) {
      const th = make("th"); th.scope = "col"; th.dataset.variant = variant.id;
      const title = `${variant.record.kind === "trace" && showStatePicker ? "Trace" : "Variant"} ${variant.ordinal}`;
      const inspect = action(title, () => this.inspectVariant(variant), `variant:${variant.id}`); inspect.setAttribute("aria-label", `Inspect ${title.toLowerCase()}`); th.append(inspect);
      if (this.selection) {
        const select = make("input"); select.type = "checkbox"; select.className = "variant-selection";
        select.setAttribute("aria-label", `Select variant ${variant.ordinal}`); select.dataset.matrixFocus = `select:${variant.id}`;
        select.onchange = () => this.selection!.set(variant.id, select.checked); th.prepend(select);
      }
      this.linkHover(th, variant.id);
      if (this.#run.ticket.tool === "configure" || this.selection) {
        const remove = action("×", () => { this.model.remove(variant.id); this.render(); }, `remove:${variant.id}`);
        remove.className = "matrix-remove"; remove.setAttribute("aria-label", `Remove variant ${variant.ordinal}`); remove.title = "Remove from the working set; Undo is available"; th.append(remove);
      }
      header.append(th);
    }
    head.replaceChildren(header);
    const body = this.get<HTMLTableSectionElement>("tbody"), fragment = document.createDocumentFragment();
    for (const row of snapshot.rows) {
      const tr = make("tr"), th = make("th"); th.scope = "row"; tr.dataset.row = row.key; th.title = row.names.join("/");
      if (snapshot.uniform.has(row.key)) tr.classList.add("matrix-uniform");
      const label = make("div"); label.className = "matrix-row-label"; label.style.paddingInlineStart = `${Math.min(row.path.length - 1, 5) * 10}px`;
      const expand = action(this.model.expanded(row) ? "▾" : "▸", () => { this.model.toggle(row); this.render(); }, `expand:${row.key}`);
      expand.className = "matrix-tree"; expand.disabled = !this.model.hasChildren(row); expand.setAttribute("aria-label", `${this.model.expanded(row) ? "Collapse" : "Expand"} ${row.names.join("/")}`);
      if (this.model.hasChildren(row)) expand.setAttribute("aria-expanded", String(this.model.expanded(row)));
      else expand.textContent = "·";
      const name = action(this.model.query.trim() ? row.names.join("/") : row.names.at(-1)!, () => this.inspectRow(row), `row:${row.key}`);
      name.className = "matrix-name"; name.title = `${row.names.join("/")} · ${row.declaration.uid}`;
      label.append(expand, name);
      const feature = make("div"); feature.className = "matrix-feature"; feature.append(label);
      const controls = make("div"); controls.className = "matrix-row-controls";
      const decision = choice(this.model.filter(row.key).choice, `Choice for ${row.names.join("/")}`, value => { this.model.setFilter(row.key, { choice: value }); this.render(); });
      decision.dataset.matrixFocus = `choice:${row.key}`; controls.append(decision);
      if (row.valued) {
        const filter = action("Value…", () => this.inspectFilter(row), `filter:${row.key}`);
        filter.setAttribute("aria-label", `Value filter for ${row.names.join("/")}`); controls.append(filter);
      }
      if (row.numeric) {
        const direction = this.model.sortDirection(row.key), next: SortDirection = direction === "original" ? "ascending" : direction === "ascending" ? "descending" : "original";
        const sort = action(direction === "ascending" ? "↑" : direction === "descending" ? "↓" : "↕", () => { this.model.sort(row.key, next); this.render(); }, `sort:${row.key}`);
        sort.setAttribute("aria-label", `Sort variants by ${row.names.join("/")}: ${next}`); sort.title = sort.getAttribute("aria-label")!;
        th.setAttribute("aria-sort", direction === "original" ? "none" : direction); controls.append(sort);
      }
      feature.append(controls); th.append(feature); tr.append(th);
      for (const variant of snapshot.variants) {
        const cell = this.model.cell(row, variant), td = make("td"); td.dataset.variant = variant.id; this.linkHover(td, variant.id);
        const inspect = action(cell.text, () => this.inspectCell(row, variant), `cell:${row.key}:${variant.id}`);
        inspect.title = cell.text; inspect.setAttribute("aria-label", `Inspect ${row.names.join("/")}, variant ${variant.ordinal}: ${cell.text}`);
        td.append(inspect); tr.append(td);
      }
      fragment.append(tr);
    }
    if (!snapshot.rows.length) {
      const tr = make("tr"), td = make("td", "No feature rows match. Clear Find or show nested qualities."); td.colSpan = snapshot.variants.length + 1; tr.append(td); fragment.append(tr);
    }
    body.replaceChildren(fragment);
    this.get(".matrix-row-page").textContent = snapshot.totalRows ? `${snapshot.rowPage * MATRIX_ROWS + 1}–${Math.min((snapshot.rowPage + 1) * MATRIX_ROWS, snapshot.totalRows)} / ${snapshot.totalRows}` : "0 / 0";
    this.get<HTMLButtonElement>(".matrix-row-previous").disabled = snapshot.rowPage === 0;
    this.get<HTMLButtonElement>(".matrix-row-next").disabled = (snapshot.rowPage + 1) * MATRIX_ROWS >= snapshot.totalRows;
    const page = this.get<HTMLInputElement>(".matrix-page"); page.value = String(snapshot.page + 1); page.max = String(Math.max(1, Math.ceil(snapshot.matching.length / MATRIX_COLUMNS)));
    this.get(".matrix-page-count").textContent = `/ ${page.max}`;
    this.get<HTMLButtonElement>(".matrix-previous").disabled = snapshot.page === 0;
    this.get<HTMLButtonElement>(".matrix-next").disabled = (snapshot.page + 1) * MATRIX_COLUMNS >= snapshot.matching.length;
    this.paintSelection(); this.selection?.refresh();
    viewport.scrollTop = top; viewport.scrollLeft = left;
    if (focused) (this.element.querySelector<HTMLElement>(`[data-matrix-focus="${CSS.escape(focused)}"]`) ?? viewport).focus({ preventScroll: true });
  }
  // [impl->req~feature-constraints~1]
  private inspectConstraints(): void {
    const run = this.#run, result = featureConstraints(this.model);
    const overlay = this.#actions.overlay("Feature-choice constraints"), host = make("section");
    host.className = "constraint-view"; overlay.append(host);
    paragraph(host, "Source", `${run.source.entry} · ${run.ticket.tool} / ${run.ticket.slot} · revision ${run.ticket.revision}`);
    if (!run.matchesCurrentSource) host.append(make("p", "The editor has newer changes. These choices belong to the captured model above; review their paths before pasting."));
    const help = make("details"); help.append(make("summary", "How to apply these choices"), make("p", "Paste at the top level of the matching model, then Compile and Get instances. Require means some occurrence across all parent instances; Exclude means none. Value/range and display filters are not included. Temporal constraints apply in every state.")); host.append(help);
    if (result.issues.length) {
      host.append(make("p", "The complete constraint set cannot be exported. Feature filtering remains available."));
      const list = make("ul"); list.className = "constraint-issues";
      for (const issue of result.issues) list.append(make("li", `${issue.projection} (declared at ${issue.declaration}): ${issue.message}`));
      host.append(list);
    } else if (!result.choices) host.append(make("p", "No feature choices yet. Choose Require or Exclude on a matrix row; value filters alone do not generate constraints."));
    const text = make("textarea"); text.className = "feature-constraints"; text.readOnly = true;
    text.setAttribute("aria-label", "Generated feature constraints"); text.value = result.text ?? ""; text.rows = 3; text.hidden = result.text === null;
    host.append(text);
    const message = make("p"); message.className = "constraint-status"; message.setAttribute("role", "status");
    const copy = action("Copy constraints", () => { void (async () => {
      try { await navigator.clipboard.writeText(result.text!); message.textContent = "Constraints copied."; }
      catch { text.focus(); text.select(); message.textContent = "Clipboard access failed. The constraints are selected; copy them manually."; }
    })(); });
    const save = action("Save constraints", () => this.#actions.download(result.text!, run.source.entry.split("/").at(-1)!.replace(/\.cfr$/u, "") + ".constraints.cfr", "text/plain;charset=utf-8"));
    copy.disabled = save.disabled = !result.text;
    const buttons = make("div"); buttons.className = "constraint-actions"; buttons.append(copy, save); host.append(buttons, message);
  }
  private inspectRow(row: MatrixRow): void {
    const host = this.#actions.overlay(`Feature · ${row.names.join("/")}`); this.describeRow(host, row);
    const edit = action("Edit feature/value filter…", () => this.inspectFilter(row)); host.append(edit);
  }
  private describeRow(host: HTMLElement, row: MatrixRow): void {
    paragraph(host, "Projection", row.names.join("/")); paragraph(host, "Declaration", row.declaration.path.join("/")); paragraph(host, "UID", row.declaration.uid);
    paragraph(host, "Cardinality", `${row.declaration.shape.cardinality.min}…${row.declaration.shape.cardinality.max === -1 ? "*" : row.declaration.shape.cardinality.max}`);
    const supers = this.model.dataset.schema.lineage(row.declaration.uid).slice(1);
    if (supers.length) paragraph(host, "Inherited from", supers.map(d => d.path.join("/")).join(" → "));
    const ref = this.model.dataset.schema.reference(row.declaration.uid);
    if (ref) paragraph(host, "Reference type", ref.primitive ?? (ref.targets.map(id => this.model.dataset.schema.declaration(id).path.join("/")).join(" | ") || "Unresolved native type"));
  }
  // [impl->req~saved-results~1]
  private inspectExport(): void {
    const run = this.#run;
    const host = this.#actions.overlay("Export results");
    const stem = run.source.entry.split("/").at(-1)!.replace(/\.cfr$/u, "");
    paragraph(host, "Source", `${run.source.entry} · ${run.ticket.tool} / ${run.ticket.slot} · revision ${run.ticket.revision}`);
    if (!run.matchesCurrentSource) host.append(make("p", "The editor has newer edits. Exports contain the captured run above, preserving original lossless JSON records and concrete identities in retained order."));

    const options: { key: ExportMembership; label: string; definition: string }[] = [
      { key: "all", label: "All retained", definition: "Every retained record from this run, including removed and filtered-out variants, in original order." },
      { key: "working", label: "Working", definition: "Every non-removed variant, including filtered-out variants, in original order." },
      { key: "matching", label: "Matching", definition: "Every non-removed variant matching active feature, value, objective and ID filters across all pages, in original order." },
      ...(this.selection ? [{ key: "selected" as const, label: "Selected", definition: "Every selected retained variant across all pages, including filtered-out and working-removed variants, in original order." }] : []),
    ];

    const counts = new Map<ExportMembership, number>(options.map(opt => [opt.key, this.model.exportRecords(opt.key, this.selection).length]));
    let chosen: ExportMembership = (counts.get("working") ?? 0) > 0 ? "working" : "all";

    const fieldset = make("fieldset");
    fieldset.className = "export-membership";
    fieldset.append(make("legend", "Choose record set"));
    const status = make("p"); status.className = "export-status"; status.setAttribute("role", "status");
    const downloadData = make("button", "Download .data (native JSON)"); downloadData.type = "button"; downloadData.className = "export-download-data";
    const downloadRun = make("button", "Download saved run (.clafer-run.json)"); downloadRun.type = "button"; downloadRun.className = "export-download-run";

    const syncButtons = (): void => {
      const count = counts.get(chosen) ?? 0;
      downloadData.disabled = count === 0;
      downloadRun.disabled = !this.#actions.savedRun || !analysisContext(this.#run);
    };

    for (const opt of options) {
      const count = counts.get(opt.key) ?? 0;
      const row = make("label"); row.className = "export-option";
      const radio = make("input"); radio.type = "radio"; radio.name = "export-membership"; radio.value = opt.key; radio.checked = opt.key === chosen;
      radio.onchange = () => { if (radio.checked) { chosen = opt.key; syncButtons(); } };
      const title = make("strong", `${opt.label} (${count})`);
      const desc = make("span", ` — ${opt.definition}`);
      row.append(radio, " ", title, desc);
      fieldset.append(row);
    }

    downloadData.onclick = () => {
      const records = this.model.exportRecords(chosen, this.selection);
      const text = this.model.exportData(chosen, this.selection);
      const name = `${stem}.${chosen}.data`;
      this.#actions.download(text, name, "text/plain;charset=utf-8");
      const msg = `Exported ${records.length} ${chosen} records to ${name} from ${run.ticket.slot}, revision ${run.ticket.revision}.`;
      status.textContent = msg;
      this.#actions.notify(msg);
    };
    downloadRun.onclick = () => {
      if (!this.#actions.savedRun) return;
      try {
        const records = this.model.exportRecords(chosen, this.selection);
        const text = this.#actions.savedRun(this.#run, chosen, records);
        const name = `${stem}.${chosen}.clafer-run.json`;
        this.#actions.download(text, name, "application/json;charset=utf-8");
        const msg = `Exported paired saved run (${records.length} ${chosen} records) to ${name}.`;
        status.textContent = msg;
        this.#actions.notify(msg);
      } catch (error) {
        status.textContent = `Saved-run export failed: ${error instanceof Error ? error.message : String(error)}`;
      }
    };

    syncButtons();
    const actionsRow = make("div"); actionsRow.className = "constraint-actions"; actionsRow.append(downloadData, downloadRun);
    host.append(fieldset, actionsRow, status);
  }
  private context(host: HTMLElement, variant: ResultVariant): void {
    paragraph(host, "Source", `${this.#run.ticket.tool} / ${this.#run.ticket.slot} · revision ${this.#run.ticket.revision}`);
    const record = this.#run.session?.records[variant.ordinal - 1];
    const imported = importedOrigin(this.#run, variant.ordinal);
    if (this.#run.savedRun) {
      const p = this.#run.savedRun;
      paragraph(host, "Data origin", `Restored from saved run (${p.membership} · ${p.backend ?? "model-only"} · ${p.outcome} · exported ${new Date(p.exportedAt).toLocaleString()}); not re-verified by a solver`);
    } else if (imported) paragraph(host, "Data origin", `${imported.name} · imported; feasibility and optimality not verified`);
    else if (this.#run.session?.snapshot?.generation.cache?.origin) paragraph(host, "Data origin", `Cached native result from ${new Date(this.#run.session.snapshot.generation.cache.origin.completedAt).toLocaleString()}; no new solver search`);
    if (record) paragraph(host, "Captured bounds", `Revision ${record.boundsRevision} · scope ${record.bounds?.defaultScope ?? "unavailable"}`);
    else if (this.#run.savedRun?.effectiveBounds) paragraph(host, "Captured bounds", `Saved effective scope ${this.#run.savedRun.effectiveBounds.defaultScope}`);
    if (variant.record.kind === "trace") paragraph(host, "Trace", `${variant.states.length} states · loop to state ${variant.loop}`);
  }
  inspectVariant(variant: ResultVariant): void {
    const host = this.#actions.overlay(`Variant ${variant.ordinal}`); this.context(host, variant);
    const pre = make("pre", variant.record.json); pre.setAttribute("aria-label", "Original result record"); host.append(pre);
  }
  inspectCell(row: MatrixRow, variant: ResultVariant): void {
    const host = this.#actions.overlay(`${row.names.join("/")} · variant ${variant.ordinal}`);
    this.context(host, variant); this.describeRow(host, row);
    const cell = this.model.cell(row, variant);
    if (!cell.stateAvailable) { host.append(make("p", `This trace has no state ${this.model.state}. Choose an earlier state.`)); return; }
    if (!cell.nodes.length) { host.append(make("p", "This feature is absent in the selected instance/state.")); return; }
    for (const node of cell.nodes) this.describeNode(host, node, variant);
  }
  private describeNode(host: HTMLElement, node: ResultNode, variant: ResultVariant): void {
    const section = make("section"); section.append(make("h3", node.id));
    paragraph(section, "Concrete path", node.concretePath.join("/"));
    paragraph(section, "Value", node.value.kind === "string" ? JSON.stringify(node.value.text) : valueText(node.value));
    if (node.value.kind === "number") {
      paragraph(section, "Type", node.value.type);
      const exact = node.value.exact;
      paragraph(section, "Exact mathematical value", `${exact.numerator}${exact.denominator === 1n ? "" : `/${exact.denominator}`}${exact.exponent === 0n ? "" : ` × 10^${exact.exponent}`}`);
    }
    if (node.value.kind === "bitvector") paragraph(section, "Unsigned value", `${node.value.unsigned} (${node.value.width} bits)`);
    if (node.value.kind === "reference") {
      const target = variant.states[this.model.state]!.node(node.value.target)!;
      section.append(action(`Inspect target ${target.id}`, () => {
        const next = this.#actions.overlay(`Reference target · ${target.id}`); this.context(next, variant); this.describeNode(next, target, variant);
      }));
    }
    host.append(section);
  }
  private inspectFilter(row: MatrixRow): void {
    const host = this.#actions.overlay(`Filter · ${row.names.join("/")}`), form = make("form"), current = this.model.filter(row.key);
    const feature = choice(current.choice, "Feature choice", () => {}), decision = make("label", "Feature choice "); decision.className = "field"; decision.append(feature); form.append(decision);
    const inputs = new Map<"pattern" | "min" | "max", HTMLInputElement>();
    const field = (key: "pattern" | "min" | "max", title: string): void => {
      const label = make("label", title), input = make("input"); label.className = "field";
      input.value = current[key]; input.name = key; input.autocomplete = "off"; label.append(input); form.append(label); inputs.set(key, input);
    };
    if (row.valued) field("pattern", "Value regex (case-sensitive; semicolon = OR)");
    if (row.numeric) { field("min", "Exact minimum (inclusive)"); field("max", "Exact maximum (inclusive)"); }
    if (row.numeric) form.append(make("p", "Bounds are exact decimals or fractions, or ±Infinity. Ranges use single numeric values; repeated/missing/unavailable values do not acquire an aggregate. Binary64 values compare as their exact represented values."));
    if (row.valued) form.append(make("p", "Regex matches the full, untruncated cell text. Feature, value and range filters combine; an invalid edit leaves the previous filter active."));
    const error = make("p"); error.className = "matrix-filter-error"; error.setAttribute("role", "status"); form.append(error);
    const apply = make("button", "Apply filter"); apply.type = "submit";
    const clear = action("Clear this filter", () => {
      this.model.clearFilter(row.key); feature.value = "any"; for (const input of inputs.values()) { input.value = ""; input.removeAttribute("aria-invalid"); }
      error.classList.remove("invalid"); error.textContent = "Filter cleared."; this.render();
    });
    form.append(apply, clear);
    form.onsubmit = event => {
      event.preventDefault();
      const filter: RowFilter = { choice: feature.value as Choice, pattern: inputs.get("pattern")?.value ?? "", min: inputs.get("min")?.value ?? "", max: inputs.get("max")?.value ?? "" };
      try {
        this.model.setFilter(row.key, filter); error.classList.remove("invalid"); error.textContent = "Filter applied.";
        for (const input of inputs.values()) input.removeAttribute("aria-invalid"); this.render();
      } catch (reason) {
        error.classList.add("invalid"); error.textContent = `${reason instanceof Error ? reason.message : String(reason)}. Previous filter retained.`;
        for (const input of inputs.values()) input.setAttribute("aria-invalid", "true");
      }
    };
    host.append(form);
  }
}
