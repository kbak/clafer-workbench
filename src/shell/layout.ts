// [impl->req~shell-layout~1]
export function installLayout(root: HTMLElement): { emphasize(pane: "source" | "analysis" | "output"): void; restore(): void } {
  let source = 34, output = 190;
  const workspace = root.querySelector<HTMLElement>(".workspace")!;
  const main = root.querySelector<HTMLElement>(".main")!;
  const vertical = root.querySelector<HTMLElement>("#source-resizer")!;
  const horizontal = root.querySelector<HTMLElement>("#output-resizer")!;
  function apply(): void {
    const width = workspace.clientWidth;
    source = Math.min(Math.max(source, 26000 / Math.max(width, 1)), Math.max(40, 100 - 30000 / Math.max(width, 1)));
    output = Math.max(120, Math.min(output, main.clientHeight - 340));
    root.style.setProperty("--source-width", `${source}%`);
    root.style.setProperty("--output-height", `${output}px`);
    vertical.setAttribute("aria-valuemin", String(Math.ceil(26000 / Math.max(width, 1))));
    vertical.setAttribute("aria-valuemax", String(Math.floor(Math.max(40, 100 - 30000 / Math.max(width, 1)))));
    horizontal.setAttribute("aria-valuemax", String(Math.max(120, main.clientHeight - 340)));
    vertical.setAttribute("aria-valuenow", String(Math.round(source)));
    horizontal.setAttribute("aria-valuenow", String(Math.round(output)));
  }
  const bind = (handle: HTMLElement, direction: "source" | "output") => {
    handle.addEventListener("pointerdown", event => { handle.setPointerCapture(event.pointerId); event.preventDefault(); });
    handle.addEventListener("pointermove", event => {
      if (!handle.hasPointerCapture(event.pointerId)) return;
      if (direction === "source") source = (event.clientX - workspace.getBoundingClientRect().left) / workspace.clientWidth * 100;
      else output = main.getBoundingClientRect().bottom - event.clientY;
      apply();
    });
    handle.addEventListener("pointerup", event => { if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId); });
    handle.addEventListener("keydown", event => {
      if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home"].includes(event.key)) return;
      event.preventDefault();
      if (event.key === "Home") { source = 34; output = 190; }
      else if (direction === "source") source += event.key === "ArrowLeft" ? -2 : event.key === "ArrowRight" ? 2 : 0;
      else output += event.key === "ArrowUp" ? 20 : event.key === "ArrowDown" ? -20 : 0;
      apply();
    });
  };
  bind(vertical, "source"); bind(horizontal, "output");
  new ResizeObserver(apply).observe(main);
  return {
    emphasize(pane) { source = pane === "source" ? 60 : pane === "analysis" ? 26 : 34; output = pane === "output" ? main.clientHeight * .48 : 190; apply(); },
    restore() { source = 34; output = 190; apply(); },
  };
}
