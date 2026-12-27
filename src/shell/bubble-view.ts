import { BubbleModel, bubbleSlots } from "../results/bubble.ts";
import type { BubbleDimension, BubbleSlot, BubbleSnapshot, ChartDomain } from "../results/bubble.ts";
import { compareExact } from "../results/exact.ts";
import { importedOrigin } from "../results/analysis.ts";
import type { ResultVariant } from "../results/store.ts";
import type { RunView } from "../workspace/workspace.ts";
import type { MatrixPanel } from "./matrix-view.ts";
const make = <K extends keyof HTMLElementTagNameMap>(tag: K, text?: string): HTMLElementTagNameMap[K] => { const n = document.createElement(tag); if (text !== undefined) n.textContent = text; return n; };
const svg = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}, text?: string): SVGElementTagNameMap[K] => {
  const n = document.createElementNS("http://www.w3.org/2000/svg", tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v)); if (text !== undefined) n.textContent = text; return n;
};
const dragType = "application/x-clafer-objective";
// [impl->req~bubble-chart~1]
export class BubblePanel {
  readonly element = make("section");
  readonly matrix: MatrixPanel;
  readonly model: BubbleModel;
  readonly #overlay: (title: string) => HTMLElement;
  readonly #unsubscribe: () => void;
  readonly #resize: ResizeObserver;
  #run: RunView;
  #rendered = "";
  #dataKey = "";
  #active: string | null = null;
  #snapshot: BubbleSnapshot | null = null;
  #error = "";
  constructor(matrix: MatrixPanel, run: RunView, overlay: (title: string) => HTMLElement) {
    this.matrix = matrix; this.model = new BubbleModel(matrix.model); this.#run = run; this.#overlay = overlay;
    this.element.className = "bubble-panel"; this.element.setAttribute("aria-label", "Bubble objective analysis");
    this.element.innerHTML = `<div class="bubble-goals" aria-label="Drag objectives to chart assignments"></div><div class="bubble-assignments"></div><div class="bubble-actions"><span class="bubble-counts" role="status"></span><select class="bubble-variant" aria-label="Matching variant"></select><button class="bubble-toggle">Select</button><button class="bubble-inspect">Inspect</button><button class="bubble-help" aria-label="Bubble chart help">?</button></div><p class="bubble-message" role="status" hidden></p><div class="bubble-plot"></div><div class="bubble-legend"></div>`;
    const goals = matrix.model.objectives.goals; this.get(".bubble-goals").hidden = !goals.length; this.get(".bubble-assignments").hidden = !goals.length;
    for (const goal of goals) {
      const chip = make("button", `${goal.index + 1} · ${goal.direction === "min" ? "Min" : "Max"} · ${goal.expression}`); chip.className = "bubble-goal"; chip.dataset.goal = String(goal.index); chip.draggable = true; chip.title = goal.source;
      chip.setAttribute("aria-label", `Objective ${goal.index + 1}: ${goal.direction === "min" ? "Minimize" : "Maximize"} ${goal.source}`);
      chip.ondragstart = event => { event.dataTransfer?.setData(dragType, JSON.stringify({ run: run.ticket.operationId, index: goal.index })); };
      chip.onclick = () => { const host = this.#overlay(`Objective ${goal.index + 1}`); host.append(make("p", `${goal.direction === "min" ? "Minimize" : "Maximize"} · ${goal.file}:${goal.line} · captured revision ${run.ticket.revision}`), make("pre", goal.source)); };
      this.get(".bubble-goals").append(chip);
    }
    for (const slot of bubbleSlots) {
      const label = make("label", `${slot === "x" || slot === "y" ? slot.toUpperCase() : slot === "color" ? "Color" : "Size"} `); label.dataset.slot = slot;
      const select = make("select"); select.dataset.assignment = slot; select.setAttribute("aria-label", `Bubble ${slot.toUpperCase()} assignment`);
      const option = (value: string, text: string) => { const n = make("option", text); n.value = value; select.append(n); };
      if (slot === "x" || slot === "y") option("variant", "Variant index"); else option("none", "Uniform");
      for (const goal of goals) option(String(goal.index), `${goal.index + 1} · ${goal.direction === "min" ? "Min" : "Max"} · ${goal.expression}`);
      select.onchange = () => this.assign(slot, select.value === "none" ? null : select.value === "variant" ? "variant" : Number(select.value)); label.append(select);
      label.ondragover = event => { if (event.dataTransfer?.types.includes(dragType)) event.preventDefault(); };
      label.ondrop = event => {
        event.preventDefault();
        try { const value = JSON.parse(event.dataTransfer?.getData(dragType) ?? ""); if (value.run !== this.#run.ticket.operationId) throw new Error("This objective belongs to another captured analysis"); this.assign(slot, value.index); }
        catch (error) { this.#error = error instanceof Error ? error.message : String(error); this.paintState(); }
      };
      this.get(".bubble-assignments").append(label);
    }
    this.get<HTMLSelectElement>(".bubble-variant").onchange = event => { const prev = matrix.selection!.hovered; this.#active = (event.target as HTMLSelectElement).value; matrix.selection!.hover(this.#active); if (prev === this.#active) this.paintState(); };
    this.get<HTMLButtonElement>(".bubble-toggle").onclick = () => { if (this.#active) matrix.selection!.set(this.#active, !matrix.selection!.has(this.#active)); };
    this.get<HTMLButtonElement>(".bubble-inspect").onclick = () => { const v = this.#active ? matrix.model.dataset.variant(this.#active) : null; if (v) this.inspect(v); };
    this.get<HTMLButtonElement>(".bubble-help").onclick = () => {
      const host = this.#overlay("Bubble chart");
      host.append(make("p", "Drag an objective onto X, Y, Color or Size, or use its assignment menu. Click a point or press Enter/Space to toggle selection. Arrow keys and Home/End navigate plotted points; Matching variant also reaches overlapping and unplotted records. Inspect preserves all exact values and provenance."));
      host.append(make("p", "Positions, colors and radii use raw working-data ranges. Color is red–yellow–green from low to high; size maps linearly to radius 8–16. Minimize does not reverse these encodings. Constant axes are centered; constant color/size use a uniform middle value. Filtering hides points without rescaling; removal/Undo can change the domains."));
      host.append(make("p", "Selection stays shared with Matrix and Compare, including filtered-out or removed variants. Unavailable assigned values are counted as unplotted and remain inspectable. Source and Output keep their place."));
    };
    this.#unsubscribe = matrix.selection!.subscribe(change => { if (change === "data") this.render(); else this.paintState(); });
    this.#resize = new ResizeObserver(() => this.render()); this.#resize.observe(this.get(".bubble-plot"));
  }
  dispose(): void { this.#unsubscribe(); this.#resize.disconnect(); }
  private get<T extends HTMLElement = HTMLElement>(selector: string): T { return this.element.querySelector<T>(selector)!; }
  update(run: RunView): void { this.#run = run; this.matrix.update(run); this.render(); }
  private assign(slot: BubbleSlot, value: BubbleDimension): void {
    try { this.model.assign(slot, value); this.#error = ""; this.render(); }
    catch (error) { this.#error = error instanceof Error ? error.message : String(error); this.paintState(); }
  }
  private label(dimension: BubbleDimension): string {
    if (dimension === null) return "Uniform"; if (dimension === "variant") return "Variant index";
    const goal = this.matrix.model.objectives.goals[dimension]!; return `${goal.index + 1} · ${goal.direction === "min" ? "Minimize" : "Maximize"}`;
  }
  private inspect(variant: ResultVariant): void {
    const host = this.#overlay(`Objective values · variant ${variant.ordinal}`), origin = importedOrigin(this.#run, variant.ordinal);
    host.append(make("p", `${this.#run.ticket.slot} · captured revision ${this.#run.ticket.revision}${this.#run.matchesCurrentSource ? "" : " · editor has newer changes"}`));
    host.append(make("p", origin ? `${origin.name} · imported; feasibility and optimality not verified` : this.#run.session?.snapshot?.generation.cache?.origin ? "Captured cached native record; no new solver search" : "Captured native record; see Run details for search completeness"));
    const unavailable = this.#snapshot?.unavailable.find(p => p.variant.id === variant.id); if (unavailable) host.append(make("p", `Not plotted: ${unavailable.reason}`));
    for (const goal of this.matrix.model.objectives.goals) {
      const value = this.matrix.model.objectives.value(variant, goal.index);
      host.append(make("h3", `${goal.index + 1} · ${goal.direction === "min" ? "Minimize" : "Maximize"}`), make("pre", goal.source), make("p", value.kind === "number" ? `Exact value: ${value.text}` : `Unavailable: ${value.reason}`));
    }
    const raw = make("pre", variant.record.json); raw.setAttribute("aria-label", "Original chart input record"); host.append(raw);
  }
  private paintState(): void {
    const selection = this.matrix.selection!, snapshot = this.#snapshot;
    if (!snapshot) return;
    const selected = selection.size;
    this.get(".bubble-counts").textContent = `${snapshot.points.length} plotted · ${snapshot.matching.length} matching / ${snapshot.working} working · ${selected} selected`;
    const message = this.#error || (!this.matrix.model.objectives.goals.length ? "This model has no objectives; no front axes are inferred." : snapshot.unavailable.length ? `${snapshot.unavailable.length} matching variants cannot be plotted with these assignments. Choose a variant and Inspect for the exact values and reason.` : !snapshot.matching.length ? "No matching variants. Check filters, working removals and the retained run outcome." : "");
    const notice = this.get(".bubble-message"); notice.hidden = !message; notice.textContent = message;
    const tabStop = snapshot.points.some(p => p.variant.id === this.#active) ? this.#active : snapshot.points[0]?.variant.id;
    for (const node of this.element.querySelectorAll<SVGGElement>(".bubble-point")) {
      const id = node.dataset.variant!;
      node.classList.toggle("analysis-selected", selection.has(id)); node.classList.toggle("analysis-hovered", selection.hovered === id);
      node.setAttribute("aria-pressed", String(selection.has(id))); node.setAttribute("tabindex", id === tabStop ? "0" : "-1");
    }
    const chart = this.element.querySelector(".bubble-plot svg"); chart?.querySelector(".bubble-highlight")?.remove();
    if (selection.hovered) {
      const original = this.element.querySelector<SVGGElement>(`.bubble-point[data-variant="${CSS.escape(selection.hovered)}"]`);
      if (original && chart) {
        const highlight = original.cloneNode(true) as SVGGElement; highlight.setAttribute("class", "bubble-highlight"); highlight.setAttribute("aria-hidden", "true"); highlight.setAttribute("role", "presentation"); highlight.removeAttribute("tabindex"); highlight.removeAttribute("data-variant"); chart.append(highlight);
      }
    }
    this.get<HTMLSelectElement>(".bubble-variant").value = this.#active ?? "";
    const toggle = this.get<HTMLButtonElement>(".bubble-toggle"); toggle.disabled = !this.#active; toggle.textContent = this.#active && selection.has(this.#active) ? "Unselect" : "Select"; toggle.setAttribute("aria-pressed", String(!!this.#active && selection.has(this.#active)));
    this.get<HTMLButtonElement>(".bubble-inspect").disabled = !this.#active;
  }
  private render(): void {
    const viewport = this.get(".bubble-plot"), width = viewport.clientWidth, height = viewport.clientHeight;
    if (!this.element.isConnected || width <= 0 || height <= 0) return;
    const dataKey = `${this.matrix.model.revision}:${this.model.revision}`, key = `${dataKey}:${width}:${height}`;
    if (key === this.#rendered) { this.paintState(); return; }
    if (dataKey !== this.#dataKey) { this.#dataKey = dataKey; this.#error = ""; }
    this.#rendered = key;
    const activeElement = document.activeElement, focused = activeElement instanceof SVGElement ? activeElement.dataset.variant : undefined;
    const snapshot = this.model.snapshot(); this.#snapshot = snapshot;
    if (!snapshot.matching.some(v => v.id === this.#active)) this.#active = snapshot.matching[0]?.id ?? null;
    const assignments = this.model.assignments;
    for (const slot of bubbleSlots) { const select = this.get<HTMLSelectElement>(`[data-assignment="${slot}"]`); select.value = assignments[slot] === null ? "none" : String(assignments[slot]); const d = assignments[slot]; select.title = typeof d === "number" ? this.matrix.model.objectives.goals[d]!.source : this.label(d); }
    const picker = this.get<HTMLSelectElement>(".bubble-variant"), missing = new Set(snapshot.unavailable.map(p => p.variant.id));
    picker.replaceChildren(); for (const v of snapshot.matching) { const option = make("option", `Variant ${v.ordinal}${missing.has(v.id) ? " · unplotted" : ""}`); option.value = v.id; picker.append(option); } picker.disabled = !snapshot.matching.length;
    const image = svg("svg", { viewBox: `0 0 ${width} ${height}`, width, height, role: "group", "aria-label": "Bubble points; arrows navigate, Enter or Space selects" });
    const left = Math.min(125, width / 3), right = width - 20, top = 18, bottom = Math.max(top + 20, height - 40);
    const line = (x1: number, y1: number, x2: number, y2: number) => image.append(svg("line", { x1, y1, x2, y2, stroke: "#cad8df" }));
    const axis = (slot: "x" | "y", domain: ChartDomain | null) => {
      if (!domain) return;
      const constant = compareExact(domain.min.exact, domain.max.exact) === 0;
      if (slot === "x") {
        line(left, bottom, right, bottom);
        image.append(svg("text", { x: left, y: bottom + 14, "text-anchor": "start", class: "bubble-domain" }, domain.min.text));
        if (!constant) image.append(svg("text", { x: right, y: bottom + 14, "text-anchor": "end", class: "bubble-domain" }, domain.max.text));
        image.append(svg("text", { x: (left + right) / 2, y: height - 5, "text-anchor": "middle", class: "bubble-axis-label" }, `${this.label(assignments.x)}${constant ? " · constant" : ""}`));
      } else {
        line(left, top, left, bottom);
        image.append(svg("text", { x: left - 5, y: bottom, "text-anchor": "end", class: "bubble-domain" }, domain.min.text));
        if (!constant) image.append(svg("text", { x: left - 5, y: top + 4, "text-anchor": "end", class: "bubble-domain" }, domain.max.text));
        image.append(svg("text", { x: 7, y: 11, class: "bubble-axis-label" }, `${this.label(assignments.y)}${constant ? " · constant" : ""}`));
      }
    };
    if (this.matrix.model.objectives.goals.length) { axis("x", snapshot.domains.x); axis("y", snapshot.domains.y); }
    for (const [index, point] of snapshot.points.entries()) {
      if (!this.matrix.model.objectives.goals.length) break;
      const id = point.variant.id, node = svg("g", { class: "bubble-point", transform: `translate(${left + point.x * (right - left)},${bottom - point.y * (bottom - top)})`, role: "button", "aria-label": `Variant ${point.variant.ordinal}`, "data-variant": id });
      node.append(svg("circle", { r: point.radius, fill: point.color }), svg("text", { "text-anchor": "middle", y: 3, "aria-hidden": "true" }, String(point.variant.ordinal)), svg("title", {}, `Variant ${point.variant.ordinal} · click or Enter/Space to select; Inspect shows exact values`));
      const activate = () => { const prev = this.matrix.selection!.hovered; this.#active = id; this.matrix.selection!.hover(id); if (prev === id) this.paintState(); };
      node.onmouseenter = activate; node.onmouseleave = () => this.matrix.selection!.hover(null); node.onfocus = activate; node.onblur = () => this.matrix.selection!.hover(null);
      node.onclick = () => { activate(); this.matrix.selection!.set(id, !this.matrix.selection!.has(id)); };
      node.ondblclick = () => this.inspect(point.variant);
      node.onkeydown = event => {
        if (event.key === "Enter" || event.key === " ") { event.preventDefault(); this.matrix.selection!.set(id, !this.matrix.selection!.has(id)); return; }
        const next = event.key === "Home" ? 0 : event.key === "End" ? snapshot.points.length - 1 : ["ArrowRight", "ArrowDown"].includes(event.key) ? Math.min(index + 1, snapshot.points.length - 1) : ["ArrowLeft", "ArrowUp"].includes(event.key) ? Math.max(0, index - 1) : -1;
        if (next >= 0) { event.preventDefault(); const id = snapshot.points[next]!.variant.id; this.element.querySelector<SVGGElement>(`.bubble-point[data-variant="${CSS.escape(id)}"]`)?.focus({ preventScroll: true }); }
      };
      image.append(node);
    }
    viewport.replaceChildren(image);
    const legend = this.get(".bubble-legend"); legend.replaceChildren(); legend.hidden = !this.matrix.model.objectives.goals.length;
    for (const slot of ["color", "size"] as const) {
      const domain = snapshot.domains[slot], constant = domain && compareExact(domain.min.exact, domain.max.exact) === 0;
      const text = assignments[slot] === null ? `${slot}: uniform` : domain ? `${slot}: ${domain.min.text}${constant ? " · constant" : ` → ${domain.max.text}`}` : `${slot}: unavailable`;
      const item = make("span", text); item.className = `bubble-${slot}-legend${assignments[slot] !== null && domain ? constant ? " constant" : " variable" : ""}`; item.title = `${this.label(assignments[slot])} · ${text}${slot === "size" ? " · radius 8–16, constant 12" : " · red–yellow–green, constant yellow"}`; legend.append(item);
    }
    this.paintState();
    if (focused) (this.element.querySelector<SVGGElement>(`.bubble-point[data-variant="${CSS.escape(focused)}"]`) ?? picker).focus({ preventScroll: true });
  }
}
