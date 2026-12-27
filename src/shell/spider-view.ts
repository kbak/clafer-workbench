import { SpiderModel } from "../results/spider.ts";
import type { SpiderSeries, SpiderSnapshot } from "../results/spider.ts";
import type { RunView } from "../workspace/workspace.ts";
import { inspectChartVariant } from "./chart-inspector.ts";
import type { MatrixPanel } from "./matrix-view.ts";

const PALETTE = [
  "#1f77b4", "#ff7f0e", "#2ca02c", "#d62728", "#9467bd",
  "#8c564b", "#e377c2", "#7f7f7f", "#bcbd22", "#17becf",
] as const;

const make = <K extends keyof HTMLElementTagNameMap>(tag: K, text?: string): HTMLElementTagNameMap[K] => {
  const n = document.createElement(tag);
  if (text !== undefined) n.textContent = text;
  return n;
};
const svg = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}, text?: string): SVGElementTagNameMap[K] => {
  const n = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
  if (text !== undefined) n.textContent = text;
  return n;
};

// [impl->req~spider-chart~1]
export class SpiderPanel {
  readonly element = make("section");
  readonly model: SpiderModel;
  readonly #matrix: MatrixPanel;
  readonly #overlay: (title: string) => HTMLElement;
  readonly #unsubscribe: () => void;
  readonly #resize: ResizeObserver;
  #run: RunView;
  #snapshot: SpiderSnapshot | null = null;
  #rendered = "";
  #active: string | null = null;

  constructor(matrix: MatrixPanel, run: RunView, overlay: (title: string) => HTMLElement) {
    this.#matrix = matrix;
    this.#run = run;
    this.#overlay = overlay;
    this.model = new SpiderModel(matrix.selection!);
    this.element.className = "spider-panel";
    this.element.setAttribute("aria-label", "Spider chart for selected variants");
    this.element.innerHTML = `<div class="spider-actions"><span class="spider-counts" role="status"></span><button class="spider-select-matching">Select matching</button><button class="spider-clear">Clear selection</button><select class="spider-variant" aria-label="Selected spider variant"></select><button class="spider-inspect">Inspect</button><button class="spider-unselect">Unselect</button><button class="spider-help" aria-label="Spider chart help">?</button></div><p class="spider-message" role="status" hidden></p><div class="spider-body"><div class="spider-plot" tabindex="0" aria-label="Spider radar chart across captured objectives"></div><aside class="spider-legend" aria-label="Selected variants legend"></aside></div>`;

    const selection = matrix.selection!;
    this.get<HTMLButtonElement>(".spider-select-matching").onclick = () => selection.selectMatching();
    this.get<HTMLButtonElement>(".spider-clear").onclick = () => selection.clear();
    this.get<HTMLSelectElement>(".spider-variant").onchange = event => {
      const id = (event.target as HTMLSelectElement).value || null;
      const prev = selection.hovered;
      this.#active = id;
      selection.hover(id);
      if (prev === id) this.paintState();
    };
    this.get<HTMLButtonElement>(".spider-inspect").onclick = () => {
      const series = this.#snapshot?.series.find(s => s.variant.id === this.#active);
      if (series) this.inspect(series);
    };
    this.get<HTMLButtonElement>(".spider-unselect").onclick = () => {
      if (this.#active) selection.set(this.#active, false);
    };
    this.get<HTMLButtonElement>(".spider-help").onclick = () => {
      const body = overlay("Spider chart");
      body.append(
        make("p", "Spider compares all currently selected retained variants across every captured objective in native order, with no three-variant cap. Filtered-out and removed variants remain plotted with explicit labels, matching Compare."),
        make("p", "Every axis shares one common raw scale from 0 to at least 10 (the largest numeric value across selected variants and 10). Minimize never reverses an axis."),
        make("p", "Negative objective values clamp to 0 on the radial plot while keeping their exact negative values in tooltips and Inspect. Unavailable or unrenderable values leave explicit gaps and never plot as 0."),
        make("p", "Hover or focus a polygon, vertex, legend entry or picker item to highlight the same variant across Spider, Matrix, Compare, Bubble and Parallel. Use arrow keys and Home/End to move between selected variants; Enter or Space opens exact inspection."),
      );
    };

    this.#unsubscribe = selection.subscribe(change => {
      if (change === "hover") this.paintState();
      else if (this.element.isConnected) this.render();
    });
    this.#resize = new ResizeObserver(() => this.render());
    this.#resize.observe(this.get(".spider-plot"));
  }

  dispose(): void { this.#unsubscribe(); this.#resize.disconnect(); }
  update(run: RunView): void { this.#run = run; this.#matrix.update(run); this.render(); }
  private get<T extends HTMLElement = HTMLElement>(selector: string): T { return this.element.querySelector<T>(selector)!; }
  private color(index: number): string { return PALETTE[index % PALETTE.length]!; }
  private goalLabel(index: number): string {
    const g = this.#matrix.model.objectives.goals[index]!;
    return `${index + 1} · ${g.direction === "min" ? "Min" : "Max"} · ${g.expression}`;
  }
  private statusLabel(series: SpiderSeries): string {
    const parts: string[] = [];
    if (!series.working) parts.push("Removed from working");
    else if (!series.matching) parts.push("Filtered out");
    if (series.clampedCount) parts.push(`${series.clampedCount} clamped to 0`);
    if (series.missingCount) parts.push(`${series.missingCount} unavailable`);
    return parts.join(" · ");
  }
  private inspect(series: SpiderSeries): void {
    const notes: string[] = [];
    if (!series.working) notes.push("Removed from working set");
    else if (!series.matching) notes.push("Filtered out by active filters");
    const clamped = series.vertices.filter(v => v.clamped).map(v => `${this.goalLabel(v.goalIndex)}: ${v.value.kind === "number" ? v.value.text : ""} (plotted at 0)`);
    if (clamped.length) notes.push(`Negative values clamped to 0 on spider plot: ${clamped.join("; ")}`);
    const missing = series.vertices.filter(v => v.position === null).map(v => `${this.goalLabel(v.goalIndex)}: ${v.reason}`);
    if (missing.length) notes.push(`Unavailable spider coordinates: ${missing.join("; ")}`);
    inspectChartVariant(this.#matrix, this.#run, series.variant, this.#overlay, notes.length ? notes.join(". ") : undefined);
  }
  private inspectAxis(goalIndex: number): void {
    const g = this.#matrix.model.objectives.goals[goalIndex]!;
    const body = this.#overlay(this.goalLabel(goalIndex));
    body.append(
      make("p", `${this.#run.ticket.tool} / ${this.#run.ticket.slot} · captured revision ${this.#run.ticket.revision}${this.#run.matchesCurrentSource ? "" : " · editor has newer changes"}`),
      make("p", `${g.direction === "min" ? "Minimize" : "Maximize"} · ${g.file}:${g.line} · common raw scale 0 to ${this.#snapshot?.maxValue.text ?? "10"} (no minimization reversal)`),
      make("pre", g.source),
    );
  }
  private activate(id: string): void {
    const selection = this.#matrix.selection!;
    const prev = selection.hovered;
    this.#active = id;
    selection.hover(id);
    if (prev === id) this.paintState();
  }

  private paintState(): void {
    const snapshot = this.#snapshot;
    if (!snapshot) return;
    const selection = this.#matrix.selection!;
    const hovered = selection.hovered;
    const hoveredSelected = hovered && snapshot.series.some(s => s.variant.id === hovered) ? hovered : null;
    const removed = snapshot.series.filter(s => !s.working).length;
    const hidden = snapshot.series.filter(s => s.working && !s.matching).length;
    const scaleText = snapshot.goals.length ? ` · scale 0–${snapshot.maxValue.text.length > 16 ? snapshot.maxValue.text.slice(0, 15) + "…" : snapshot.maxValue.text}` : "";
    this.get(".spider-counts").textContent = `${snapshot.series.length} selected${hidden ? ` · ${hidden} filtered out` : ""}${removed ? ` · ${removed} removed` : ""}${scaleText}`;

    const messages: string[] = [];
    if (!snapshot.goals.length) messages.push("This model has no objectives; no spider axes are inferred.");
    else if (!snapshot.series.length) messages.push("Select variants for comparison in Matrix, Bubble, Parallel, Compare, or use Select matching.");
    else {
      if (snapshot.clamped) messages.push(`${snapshot.clamped} selected ${snapshot.clamped === 1 ? "variant has" : "variants have"} negative objective values clamped to 0 on the radial plot; tooltips and Inspect keep exact negative values.`);
      if (snapshot.incomplete) messages.push(`${snapshot.incomplete} selected ${snapshot.incomplete === 1 ? "variant has" : "variants have"} unavailable coordinates omitted from the plot; Inspect shows exact reasons.`);
    }
    const messageEl = this.get(".spider-message");
    messageEl.textContent = messages.join(" ");
    messageEl.hidden = !messages.length;

    const svgEl = this.element.querySelector<SVGSVGElement>(".spider-plot svg");
    svgEl?.classList.toggle("spider-has-hover", hoveredSelected !== null);
    const tab = snapshot.series.some(s => s.variant.id === this.#active) ? this.#active : snapshot.series[0]?.variant.id;
    for (const node of this.element.querySelectorAll<SVGGElement>(".spider-series")) {
      const id = node.dataset.variant!;
      node.classList.toggle("analysis-hovered", hovered === id);
      node.setAttribute("tabindex", id === tab ? "0" : "-1");
    }
    for (const item of this.element.querySelectorAll<HTMLElement>(".spider-legend-item")) {
      item.classList.toggle("analysis-hovered", hovered === item.dataset.variant);
    }
    const foreground = this.element.querySelector<SVGGElement>(".spider-foreground");
    foreground?.replaceChildren();
    if (hoveredSelected && foreground) {
      const node = this.element.querySelector<SVGGElement>(`.spider-series[data-variant="${CSS.escape(hoveredSelected)}"]`);
      if (node) {
        const copy = node.cloneNode(true) as SVGGElement;
        copy.setAttribute("class", "spider-highlight");
        copy.removeAttribute("data-variant");
        copy.removeAttribute("tabindex");
        copy.setAttribute("aria-hidden", "true");
        copy.setAttribute("role", "presentation");
        foreground.append(copy);
      }
    }
    const picker = this.get<HTMLSelectElement>(".spider-variant");
    picker.value = this.#active ?? "";
    picker.disabled = !snapshot.series.length;
    this.get<HTMLButtonElement>(".spider-clear").disabled = !snapshot.series.length;
    this.get<HTMLButtonElement>(".spider-inspect").disabled = !this.#active;
    this.get<HTMLButtonElement>(".spider-unselect").disabled = !this.#active;
  }

  private render(): void {
    const plot = this.get(".spider-plot");
    const clientWidth = plot.clientWidth;
    const clientHeight = plot.clientHeight;
    if (!this.element.isConnected || !clientWidth || !clientHeight) return;
    const selection = this.#matrix.selection!;
    const key = `${this.#matrix.model.revision}:${selection.revision}:${clientWidth}:${clientHeight}`;
    if (key === this.#rendered) { this.paintState(); return; }
    this.#rendered = key;

    const focused = this.element.contains(document.activeElement)
      ? {
          variant: document.activeElement instanceof SVGElement ? document.activeElement.dataset.variant : undefined,
          axis: document.activeElement instanceof SVGElement ? document.activeElement.dataset.axis : undefined,
          control: document.activeElement instanceof HTMLElement ? document.activeElement.dataset.spiderFocus : undefined,
        }
      : null;

    const snapshot = this.model.snapshot();
    this.#snapshot = snapshot;
    if (!snapshot.series.some(s => s.variant.id === this.#active)) this.#active = snapshot.series[0]?.variant.id ?? null;

    const picker = this.get<HTMLSelectElement>(".spider-variant");
    picker.replaceChildren();
    for (const s of snapshot.series) {
      const status = this.statusLabel(s);
      const option = make("option", `Variant ${s.variant.ordinal}${status ? ` · ${status}` : ""}`);
      option.value = s.variant.id;
      picker.append(option);
    }

    const legend = this.get(".spider-legend");
    const legendScroll = legend.scrollTop;
    legend.replaceChildren();
    const heading = make("div", `Variants (${snapshot.series.length})`);
    heading.className = "spider-legend-title";
    legend.append(heading);
    if (!snapshot.series.length) {
      const empty = make("p", "No variants selected.");
      empty.className = "spider-legend-empty";
      legend.append(empty);
    } else {
      const list = make("ul");
      list.className = "spider-legend-list";
      for (const s of snapshot.series) {
        const li = make("li");
        li.className = "spider-legend-item";
        li.dataset.variant = s.variant.id;
        const swatch = make("span");
        swatch.className = "spider-swatch";
        swatch.style.background = this.color(s.colorIndex);
        swatch.setAttribute("aria-hidden", "true");
        const main = make("button", `Variant ${s.variant.ordinal}`);
        main.type = "button";
        main.className = "spider-legend-select";
        main.dataset.spiderFocus = `legend:${s.variant.id}`;
        main.onclick = () => { this.activate(s.variant.id); this.inspect(s); };
        const remove = make("button", "×");
        remove.type = "button";
        remove.className = "spider-legend-remove";
        remove.setAttribute("aria-label", `Unselect variant ${s.variant.ordinal}`);
        remove.dataset.spiderFocus = `unselect:${s.variant.id}`;
        remove.onclick = () => selection.set(s.variant.id, false);
        li.onmouseenter = () => this.activate(s.variant.id);
        li.onmouseleave = () => selection.hover(null);
        li.addEventListener("focusin", () => this.activate(s.variant.id));
        li.addEventListener("focusout", event => { if (!li.contains(event.relatedTarget as Node)) selection.hover(null); });
        const row = make("div");
        row.className = "spider-legend-row";
        row.append(swatch, main, remove);
        li.append(row);
        const status = this.statusLabel(s);
        if (status) {
          const meta = make("div", status);
          meta.className = "spider-legend-meta";
          li.append(meta);
        }
        list.append(li);
      }
      legend.append(list);
    }
    legend.scrollTop = legendScroll;

    const goals = snapshot.goals;
    if (!goals.length || !snapshot.series.length) {
      const empty = make("p", !goals.length ? "This model has no objectives; no spider axes are inferred." : "Select variants for comparison");
      empty.className = "spider-empty";
      plot.replaceChildren(empty);
      this.paintState();
      if (focused) plot.focus({ preventScroll: true });
      return;
    }

    const total = goals.length;
    const width = Math.max(220, clientWidth);
    const height = Math.max(110, clientHeight);
    const padX = Math.min(108, Math.max(58, width * 0.22));
    const padY = Math.min(38, Math.max(22, height * 0.17));
    const cx = width / 2;
    const cy = height / 2;
    const radius = Math.max(20, Math.min(width / 2 - padX, height / 2 - padY));
    const angle = (i: number) => (i * 2 * Math.PI) / total;
    const point = (i: number, frac: number): [number, number] => [
      cx - radius * frac * Math.sin(angle(i)),
      cy - radius * frac * Math.cos(angle(i)),
    ];

    const image = svg("svg", {
      width,
      height,
      viewBox: `0 0 ${width} ${height}`,
      role: "group",
      "aria-label": "Spider polygons; arrow keys navigate selected variants, Enter or Space inspects exact values",
    });

    const grid = svg("g", { class: "spider-grid", "aria-hidden": "true" });
    for (const level of snapshot.levels) {
      if (total >= 3) {
        const pts = goals.map((_, i) => point(i, level.fraction).join(",")).join(" ");
        grid.append(svg("polygon", { points: pts, class: "spider-ring" }));
      } else {
        grid.append(svg("circle", { cx, cy, r: radius * level.fraction, class: "spider-ring" }));
      }
      const [lx, ly] = point(0, level.fraction);
      const text = svg("text", { x: lx + 5, y: ly + 3, class: "spider-level-label" }, level.label.length > 14 ? level.label.slice(0, 13) + "…" : level.label);
      text.append(svg("title", {}, level.label));
      grid.append(text);
    }
    image.append(grid);

    const axesGroup = svg("g", { class: "spider-axes" });
    for (let i = 0; i < total; i++) {
      const g = goals[i]!;
      const [ax, ay] = point(i, 1);
      const axis = svg("g", { "data-spider-axis": String(g.index) });
      axis.append(svg("line", { x1: cx, y1: cy, x2: ax, y2: ay, class: "spider-spoke" }));
      const sin = Math.sin(angle(i)), cos = Math.cos(angle(i));
      const labelX = cx - (radius + 14) * sin;
      const labelY = cy - (radius + 14) * cos;
      const anchor = Math.abs(sin) < 0.2 ? "middle" : sin > 0 ? "end" : "start";
      const fullLabel = this.goalLabel(g.index);
      const short = fullLabel.length > 22 ? fullLabel.slice(0, 21) + "…" : fullLabel;
      const label = svg("text", {
        x: Math.max(6, Math.min(width - 6, labelX)),
        y: Math.max(12, Math.min(height - 6, labelY + (cos < -0.5 ? 8 : cos > 0.5 ? -2 : 3))),
        "text-anchor": anchor,
        class: "spider-axis-label",
        role: "button",
        tabindex: 0,
        "data-axis": String(g.index),
        "aria-label": `${fullLabel}; press Enter to inspect objective`,
      }, short);
      label.append(svg("title", {}, `${fullLabel}\n${g.source}`));
      label.onclick = () => this.inspectAxis(g.index);
      label.onkeydown = event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); this.inspectAxis(g.index); } };
      axis.append(label);
      axesGroup.append(axis);
    }
    image.append(axesGroup);

    const seriesLayer = svg("g", { class: "spider-series-layer" });
    const foreground = svg("g", { class: "spider-foreground", "aria-hidden": "true" });
    for (const [seriesIndex, s] of snapshot.series.entries()) {
      const id = s.variant.id;
      const color = this.color(s.colorIndex);
      const group = svg("g", {
        class: "spider-series",
        role: "button",
        "data-variant": id,
        "aria-label": `Variant ${s.variant.ordinal}${this.statusLabel(s) ? ` (${this.statusLabel(s)})` : ""}; press Enter to inspect exact values`,
      });
      const coords = s.vertices.map((v, i) => v.position === null ? null : point(i, v.position));
      if (total >= 3 && s.missingCount === 0) {
        const pts = coords.map(c => c!.join(",")).join(" ");
        group.append(svg("polygon", {
          points: pts,
          class: "spider-polygon",
          fill: color,
          stroke: color,
        }));
      } else if (total >= 2) {
        let d = "";
        const edgeCount = total >= 3 ? total : 1;
        for (let i = 0; i < edgeCount; i++) {
          const a = coords[i], b = coords[(i + 1) % total];
          if (a && b) d += `M${a[0]},${a[1]} L${b[0]},${b[1]} `;
        }
        if (d) group.append(svg("path", { d: d.trim(), class: "spider-open-path", stroke: color, fill: "none" }));
      } else if (total === 1 && coords[0]) {
        group.append(svg("path", { d: `M${cx},${cy} L${coords[0][0]},${coords[0][1]}`, class: "spider-open-path", stroke: color, fill: "none" }));
      }
      for (let i = 0; i < total; i++) {
        const v = s.vertices[i]!, c = coords[i];
        if (!c) continue;
        const valueDesc = v.value.kind === "number" ? `${v.value.text}${v.clamped ? " (clamped to 0 on plot)" : ""}` : v.value.reason;
        const circle = svg("circle", {
          cx: c[0],
          cy: c[1],
          r: 4,
          class: `spider-vertex${v.clamped ? " spider-clamped" : ""}`,
          fill: color,
          "data-goal": String(v.goalIndex),
          "data-exact": v.value.kind === "number" ? v.value.text : "",
        });
        circle.append(svg("title", {}, `${this.goalLabel(v.goalIndex)} = ${valueDesc} [Variant ${s.variant.ordinal}]`));
        group.append(circle);
      }
      const summaryLines = s.vertices.map(v => `${this.goalLabel(v.goalIndex)}: ${v.value.kind === "number" ? v.value.text + (v.clamped ? " (clamped to 0)" : "") : `unavailable (${v.reason})`}`);
      group.append(svg("title", {}, `Variant ${s.variant.ordinal}\n${summaryLines.join("\n")}`));
      group.onmouseenter = group.onfocus = () => this.activate(id);
      group.onmouseleave = group.onblur = () => selection.hover(null);
      group.onclick = () => { this.activate(id); this.inspect(s); };
      group.onkeydown = event => {
        if (event.key === "Enter" || event.key === " ") { event.preventDefault(); this.inspect(s); return; }
        const next = event.key === "Home" ? 0
          : event.key === "End" ? snapshot.series.length - 1
          : ["ArrowRight", "ArrowDown"].includes(event.key) ? Math.min(seriesIndex + 1, snapshot.series.length - 1)
          : ["ArrowLeft", "ArrowUp"].includes(event.key) ? Math.max(0, seriesIndex - 1)
          : -1;
        if (next >= 0) {
          event.preventDefault();
          this.element.querySelector<SVGGElement>(`.spider-series[data-variant="${CSS.escape(snapshot.series[next]!.variant.id)}"]`)?.focus({ preventScroll: true });
        }
      };
      seriesLayer.append(group);
    }

    image.append(seriesLayer, foreground);
    plot.replaceChildren(image);
    this.paintState();

    if (focused?.variant) (this.element.querySelector<SVGGElement>(`.spider-series[data-variant="${CSS.escape(focused.variant)}"]`) ?? plot).focus({ preventScroll: true });
    else if (focused?.axis) (this.element.querySelector<SVGTextElement>(`.spider-axis-label[data-axis="${CSS.escape(focused.axis)}"]`) ?? plot).focus({ preventScroll: true });
    else if (focused?.control) (this.element.querySelector<HTMLElement>(`[data-spider-focus="${CSS.escape(focused.control)}"]`) ?? this.element.querySelector<HTMLElement>(".spider-legend-select") ?? plot).focus({ preventScroll: true });
  }
}
