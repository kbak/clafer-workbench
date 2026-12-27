import type { RunView } from "../workspace/workspace.ts";
import type { ComparisonKind, ComparisonRow } from "../results/selection.ts";
import { MATRIX_COLUMNS, MATRIX_ROWS } from "../results/matrix.ts";
import type { MatrixPanel } from "./matrix-view.ts";
const make = <K extends keyof HTMLElementTagNameMap>(tag: K, text?: string): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag); if (text !== undefined) node.textContent = text; return node;
};
function button(text: string, act: () => void): HTMLButtonElement { const b = make("button", text); b.type = "button"; b.onclick = act; return b; }
// [impl->req~analysis-selection~1]
export class ComparisonPanel {
  readonly element = make("section");
  readonly matrix: MatrixPanel;
  #run: RunView;
  #page = 0;
  #rowPage = 0;
  #rendered = "";
  #kind: ComparisonKind = "different";
  #hovered: string | null = null;
  #comparison: { key: string; rows: readonly ComparisonRow[] } | null = null;
  readonly #unsubscribe: () => void;
  constructor(matrix: MatrixPanel, run: RunView, download: (text: string, name: string) => void) {
    this.matrix = matrix; this.#run = run; const selection = matrix.selection!;
    this.element.className = "comparison-panel";
    this.element.innerHTML = `<div class="comparison-tools"><button class="compare-add">Select matching</button><button class="compare-clear">Clear selection</button><button class="compare-remove">Remove selected from working</button><button class="compare-undo">Undo removal</button><button class="compare-save">Save selected</button><label>Show <select class="compare-kind" aria-label="Comparison rows"><option value="different">Different</option><option value="common">Common</option><option value="unresolved">Unresolved</option></select></label></div>
<p class="comparison-counts" role="status"></p><p class="comparison-help">Selection includes filtered-out and removed variants. Save selected keeps their original records. Common/different compares exact typed values at full model paths; unavailable values stay unresolved.</p>
<div class="comparison-scroll" tabindex="0" aria-label="Selected variant comparison"><table class="matrix-table"><thead></thead><tbody></tbody></table></div>
<div class="comparison-paging"><button class="compare-row-previous">‹ Rows</button><span class="compare-row-page"></span><button class="compare-row-next">Rows ›</button><span class="spacer"></span><button class="compare-previous">‹ Selected</button><label>Page <input class="compare-page" type="number" min="1" value="1" aria-label="Selected variant page"></label><span class="compare-pages"></span><button class="compare-next">Selected ›</button></div>`;
    this.get<HTMLButtonElement>(".compare-add").onclick = () => selection.selectMatching();
    this.get<HTMLButtonElement>(".compare-clear").onclick = () => selection.clear();
    this.get<HTMLButtonElement>(".compare-remove").onclick = () => { for (const v of selection.selected()) matrix.model.remove(v.id); matrix.refresh(); };
    this.get<HTMLButtonElement>(".compare-undo").onclick = () => { matrix.model.undo(); matrix.refresh(); };
    this.get<HTMLButtonElement>(".compare-save").onclick = () => download(selection.exportSelected(), this.#run.source.entry.split("/").at(-1)!.replace(/\.cfr$/u, "") + ".selected.data");
    this.get<HTMLSelectElement>(".compare-kind").onchange = event => { this.#kind = (event.target as HTMLSelectElement).value as ComparisonKind; this.#rowPage = 0; this.render(); };
    this.get<HTMLButtonElement>(".compare-row-previous").onclick = () => { this.#rowPage--; this.render(); };
    this.get<HTMLButtonElement>(".compare-row-next").onclick = () => { this.#rowPage++; this.render(); };
    this.get<HTMLButtonElement>(".compare-previous").onclick = () => { this.#page--; this.render(); };
    this.get<HTMLButtonElement>(".compare-next").onclick = () => { this.#page++; this.render(); };
    this.get<HTMLInputElement>(".compare-page").onchange = event => {
      const input = event.target as HTMLInputElement;
      if (input.validity.valid && Number.isSafeInteger(input.valueAsNumber)) this.#page = input.valueAsNumber - 1;
      this.#rendered = ""; this.render();
    };
    this.#unsubscribe = selection.subscribe(change => { if (change === "hover") this.paintHover(); else if (this.element.isConnected) this.render(); });
  }
  dispose(): void { this.#unsubscribe(); }
  private get<T extends HTMLElement = HTMLElement>(selector: string): T { return this.element.querySelector<T>(selector)!; }
  update(run: RunView): void { this.#run = run; this.matrix.update(run); this.render(); }
  private paintHover(full = false): void {
    const next = this.matrix.selection!.hovered;
    if (full) {
      this.#hovered = next;
      for (const node of this.element.querySelectorAll<HTMLElement>("[data-variant]")) node.classList.toggle("analysis-hovered", node.dataset.variant === next);
      return;
    }
    if (this.#hovered) for (const node of this.element.querySelectorAll<HTMLElement>(`[data-variant="${CSS.escape(this.#hovered)}"]`)) node.classList.remove("analysis-hovered");
    this.#hovered = next;
    if (this.#hovered) for (const node of this.element.querySelectorAll<HTMLElement>(`[data-variant="${CSS.escape(this.#hovered)}"]`)) node.classList.add("analysis-hovered");
  }
  private link(node: HTMLElement, id: string): void {
    node.dataset.variant = id;
    node.onmouseenter = () => this.matrix.selection!.hover(id); node.onmouseleave = () => this.matrix.selection!.hover(null);
    node.addEventListener("focusin", () => this.matrix.selection!.hover(id));
    node.addEventListener("focusout", event => { if (!node.contains(event.relatedTarget as Node)) this.matrix.selection!.hover(null); });
  }
  private render(): void {
    const key = () => `${this.matrix.model.revision}:${this.matrix.selection!.revision}:${this.#page}:${this.#rowPage}:${this.#kind}`;
    if (key() === this.#rendered) return;
    const selection = this.matrix.selection!, selected = selection.selected(), membership = selection.membership();
    const removed = selected.filter(v => !membership.working.has(v.id)).length, hidden = selected.filter(v => membership.working.has(v.id) && !membership.matching.has(v.id)).length;
    const comparisonKey = `${this.matrix.model.revision}:${selection.revision}`;
    if (!selected.length) this.#comparison = null;
    else if (this.#comparison?.key !== comparisonKey) this.#comparison = { key: comparisonKey, rows: selection.comparison() };
    const comparisons = this.#comparison?.rows ?? [], rows = comparisons.filter(row => row.kind === this.#kind);
    this.#page = Math.max(0, Math.min(this.#page, Math.ceil(selected.length / MATRIX_COLUMNS) - 1));
    this.#rowPage = Math.max(0, Math.min(this.#rowPage, Math.ceil(rows.length / MATRIX_ROWS) - 1));
    const visible = selected.slice(this.#page * MATRIX_COLUMNS, (this.#page + 1) * MATRIX_COLUMNS);
    const scroll = this.get(".comparison-scroll"), top = scroll.scrollTop, left = scroll.scrollLeft;
    const focus = this.element.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.compareFocus : undefined;
    this.get(".comparison-counts").textContent = `${selected.length} selected · ${hidden} filtered out · ${removed} removed from working · ${comparisons.filter(r => r.kind === "common").length} common / ${comparisons.filter(r => r.kind === "different").length} different / ${comparisons.filter(r => r.kind === "unresolved").length} unresolved paths`;
    for (const name of [".compare-clear", ".compare-save"]) this.get<HTMLButtonElement>(name).disabled = !selected.length;
    this.get<HTMLButtonElement>(".compare-remove").disabled = !selected.some(v => membership.working.has(v.id));
    this.get<HTMLButtonElement>(".compare-undo").disabled = !this.matrix.model.dataset.canUndo;
    const tr = make("tr"), first = make("th", "Full model path"); first.scope = "col"; tr.append(first);
    for (const variant of visible) {
      const th = make("th"), label = button(`Variant ${variant.ordinal}`, () => this.matrix.inspectVariant(variant)); th.scope = "col"; this.link(th, variant.id);
      label.dataset.compareFocus = `inspect:${variant.id}`;
      const clear = button("×", () => selection.set(variant.id, false)); clear.setAttribute("aria-label", `Unselect variant ${variant.ordinal}`); clear.dataset.compareFocus = `unselect:${variant.id}`;
      th.append(label, clear);
      if (!membership.working.has(variant.id)) th.append(make("div", "Removed from working"));
      else if (!membership.matching.has(variant.id)) th.append(make("div", "Filtered out"));
      tr.append(th);
    }
    this.get("thead").replaceChildren(tr); const body = document.createDocumentFragment();
    for (const { row } of rows.slice(this.#rowPage * MATRIX_ROWS, (this.#rowPage + 1) * MATRIX_ROWS)) {
      const tr = make("tr"), label = make("th", row.names.join("/")); label.scope = "row"; label.title = row.names.join("/"); tr.dataset.row = row.key; tr.append(label);
      for (const variant of visible) {
        const td = make("td"), cell = this.matrix.model.cell(row, variant); this.link(td, variant.id);
        const inspect = button(cell.text, () => this.matrix.inspectCell(row, variant)); inspect.title = cell.text;
        inspect.setAttribute("aria-label", `Inspect comparison ${row.names.join("/")}, variant ${variant.ordinal}: ${cell.text}`);
        inspect.dataset.compareFocus = `cell:${row.key}:${variant.id}`; td.append(inspect); tr.append(td);
      }
      body.append(tr);
    }
    if (!rows.length) { const tr = make("tr"), cell = make("td", selected.length ? `No ${this.#kind} paths in this selection.` : "Select variants in Matrix or use Select matching."); cell.colSpan = visible.length + 1; tr.append(cell); body.append(tr); }
    this.get("tbody").replaceChildren(body);
    const page = this.get<HTMLInputElement>(".compare-page"); page.value = String(this.#page + 1); page.max = String(Math.max(1, Math.ceil(selected.length / MATRIX_COLUMNS)));
    this.get(".compare-pages").textContent = `/ ${page.max} · ${visible.length} shown`;
    this.get(".compare-row-page").textContent = rows.length ? `${this.#rowPage * MATRIX_ROWS + 1}–${Math.min((this.#rowPage + 1) * MATRIX_ROWS, rows.length)} / ${rows.length}` : "0 / 0";
    this.get<HTMLButtonElement>(".compare-row-previous").disabled = this.#rowPage === 0;
    this.get<HTMLButtonElement>(".compare-row-next").disabled = (this.#rowPage + 1) * MATRIX_ROWS >= rows.length;
    this.get<HTMLButtonElement>(".compare-previous").disabled = this.#page === 0;
    this.get<HTMLButtonElement>(".compare-next").disabled = (this.#page + 1) * MATRIX_COLUMNS >= selected.length;
    this.#rendered = key();
    scroll.scrollTop = top; scroll.scrollLeft = left; this.paintHover(true);
    if (focus) (this.element.querySelector<HTMLElement>(`[data-compare-focus="${CSS.escape(focus)}"]`) ?? scroll).focus({ preventScroll: true });
  }
}
