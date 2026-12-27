import type { CompileResult, CompilerArtifact } from "../toolchain/contract.ts";

/** Native renderings are document content. Isolate previews from the workbench. */
// [impl->req~compiler-artifacts~1]
// [impl->req~solution-render~1]
export function previewDocument(html: string): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  doc.querySelectorAll("script,iframe,frame,object,embed,base,meta,link,form").forEach(node => node.remove());
  for (const node of doc.querySelectorAll("*")) for (const attr of [...node.attributes]) {
    if (attr.name.toLowerCase().startsWith("on") || ["src", "srcset", "action", "formaction"].includes(attr.name.toLowerCase()) ||
      (["href", "xlink:href"].includes(attr.name.toLowerCase()) && !attr.value.startsWith("#"))) node.removeAttribute(attr.name);
  }
  const csp = doc.createElement("meta"); csp.httpEquiv = "Content-Security-Policy";
  csp.content = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'";
  doc.head.prepend(csp);
  const style = doc.createElement("style");
  style.textContent = "body{font:13px/1.6 ui-monospace,SFMono-Regular,Consolas,monospace;color:#233b4d;margin:12px;background:#fff}.file{font:600 12px/1.5 system-ui;color:#526b7b;border-color:#d6e1e8}";
  doc.head.append(style);
  return "<!doctype html>" + doc.documentElement.outerHTML;
}

// [impl->req~compiler-artifacts~1]
export function renderCompiler(host: HTMLElement, result: CompileResult, selected: (artifact: CompilerArtifact) => void): void {
  const toolbar = document.createElement("div"); toolbar.className = "artifact-toolbar";
  const label = document.createElement("label"), chooser = document.createElement("select");
  chooser.id = "artifact"; label.append("Artifact ", chooser);
  const artifacts = result.diagnosticArtifact ? [result.diagnosticArtifact] : result.artifacts;
  for (const [index, artifact] of artifacts.entries()) {
    const option = document.createElement("option"); option.value = String(index); option.textContent = artifact.label; chooser.append(option);
  }
  const toggle = document.createElement("button"); toggle.id = "artifact-view";
  const detail = document.createElement("p"); detail.className = "artifact-detail";
  detail.textContent = `Scope inference: ${result.requested.scopeStrategy ?? "native / source default"}. Scope sidecars describe this compilation.`;
  const content = document.createElement("div"); content.className = "artifact-content";
  toolbar.append(label, toggle); host.append(toolbar, detail, content);
  if (result.diagnosticArtifact) detail.textContent = "Compilation failed. This HTML highlights the reported source problems.";
  let showSource = false;
  function update(): void {
    const artifact = artifacts[Number(chooser.value)]!; selected(artifact);
    const markup = chooser.value === "0" ? result.format === "html" ? artifact.text : result.preview : undefined;
    toggle.hidden = !markup; toggle.textContent = showSource ? "Rendered view" : "Artifact source";
    content.replaceChildren();
    if (chooser.value === "0" && result.previewError) {
      const notice = document.createElement("p"); notice.textContent = result.previewError; notice.className = "result-summary"; content.append(notice);
    }
    if (markup && !showSource) {
      const frame = document.createElement("iframe"); frame.title = `${artifact.label} preview`; frame.className = "artifact-preview";
      frame.setAttribute("sandbox", ""); frame.srcdoc = previewDocument(markup); content.append(frame);
    } else { const pre = document.createElement("pre"); pre.textContent = artifact.text; content.append(pre); }
  }
  chooser.onchange = () => { showSource = false; update(); };
  toggle.onclick = () => { showSource = !showSource; update(); }; update();
}
