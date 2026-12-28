import type { DocumentView } from "../workspace/workspace.ts";
interface ConsoleView { node: HTMLPreElement; counts: Map<string, number>; blocks: Map<string, HTMLElement>; follow: boolean; scroll: number }

// [impl->req~shell-console~1]
// [impl->req~session-reload~1]
// [impl->req~scale-accessibility~1]
export class OutputConsole {
  private readonly views = new Map<string, ConsoleView>();
  private current: ConsoleView | undefined;
  readonly host: HTMLElement;
  readonly follow: HTMLInputElement;
  constructor(host: HTMLElement, follow: HTMLInputElement) {
    this.host = host; this.follow = follow;
    follow.addEventListener("change", () => {
      if (this.current) {
        this.current.follow = follow.checked;
        if (follow.checked) {
          const selection = getSelection();
          if (selection && !selection.isCollapsed && this.current.node.contains(selection.anchorNode)) selection.removeAllRanges();
          this.current.node.scrollTop = this.current.node.scrollHeight;
        }
      }
    });
    document.addEventListener("selectionchange", () => {
      const selection = getSelection();
      if (selection && !selection.isCollapsed && this.current?.node.contains(selection.anchorNode)) this.pause();
    });
  }
  private pause(): void { if (this.current) this.current.follow = this.follow.checked = false; }
  render(doc: DocumentView): void {
    let view = this.views.get(doc.source.documentId);
    if (!view) {
      const node = document.createElement("pre");
      node.className = "output-log"; node.tabIndex = 0;
      node.setAttribute("aria-label", "Raw compiler and solver output");
      view = { node, counts: new Map(), blocks: new Map(), follow: true, scroll: 0 };
      node.addEventListener("pointerdown", () => this.pause());
      node.addEventListener("wheel", () => this.pause(), { passive: true });
      node.addEventListener("keydown", event => { if (["ArrowUp", "PageUp", "Home"].includes(event.key)) this.pause(); });
      node.addEventListener("scroll", () => {
        if (this.current?.node === node && node.scrollTop + node.clientHeight < node.scrollHeight - 8) this.pause();
      });
      this.views.set(doc.source.documentId, view);
    }
    if (view !== this.current) {
      if (this.current) this.current.scroll = this.current.node.scrollTop;
      this.host.replaceChildren(view.node); this.current = view;
      view.node.scrollTop = view.scroll;
    }
    const previousScroll = view.node.scrollTop;
    let appended = false;
    for (const run of doc.runs) {
      const count = view.counts.get(run.ticket.operationId) ?? 0;
      if (view.counts.has(run.ticket.operationId) && count === run.output.length && !view.blocks.has(run.ticket.operationId)) continue;
      let block = view.blocks.get(run.ticket.operationId);
      if (!block) {
        block = document.createElement("span");
        block.className = "output-run";
        const title = document.createElement("span"); title.className = "output-origin";
        title.textContent = `${run.reloadFrom ? "Reload (includes provisional startup output)" : run.kind.startsWith("compile") ? "Compile" : run.kind === "load-model" ? "Load model (no solver run)" : "Solve"} · ${run.ticket.slot} · revision ${run.ticket.revision}\n`;
        block.append(title); view.node.append(block); view.blocks.set(run.ticket.operationId, block);
      }
      if (run.session?.snapshot?.generation.cache?.status === "hit") {
        const title = block.querySelector(".output-origin")!;
        const label = `Cached optimization (includes original solver output) · ${run.ticket.slot} · revision ${run.ticket.revision}\n`;
        if (title.textContent !== label) title.textContent = label;
      }
      for (const output of run.output.slice(count)) {
        const chunk = document.createElement("span"); chunk.className = output.stream;
        chunk.textContent = output.text; block.append(chunk); appended = true;
      }
      view.counts.set(run.ticket.operationId, run.output.length);
    }
    this.follow.checked = view.follow;
    if (appended) view.node.scrollTop = view.follow ? view.node.scrollHeight : previousScroll;
  }
  clear(doc: DocumentView): void {
    if (!this.current) return;
    this.current.node.replaceChildren(); this.current.blocks.clear();
    this.current.counts = new Map(doc.runs.map(run => [run.ticket.operationId, run.output.length]));
  }
  retain(documentIds: ReadonlySet<string>): void {
    for (const id of this.views.keys()) if (!documentIds.has(id)) this.views.delete(id);
  }
  text(): string { return this.current?.node.textContent ?? ""; }
}
