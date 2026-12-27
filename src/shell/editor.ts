import ace from "ace-builds";
import "ace-builds/src-noconflict/theme-textmate";
import "ace-builds/src-noconflict/ext-searchbox";
import "../editor/clafer-mode.js";
import { Workspace } from "../workspace/workspace.ts";

// [impl->req~shell-editor~1]
export class SourceEditor {
  readonly editor: ace.Ace.Editor;
  private readonly sessions = new Map<string, ace.Ace.EditSession>();
  private currentId = "";
  readonly workspace: Workspace;
  readonly changed: () => void;
  constructor(workspace: Workspace, element: HTMLElement, changed: () => void) {
    this.workspace = workspace; this.changed = changed;
    this.editor = ace.edit(element);
    this.editor.setTheme("ace/theme/textmate");
    this.editor.setOptions({ fontSize: 13, showPrintMargin: false, tabSize: 2, useSoftTabs: true, wrap: false });
    this.editor.textInput.getElement().setAttribute("aria-label", "Clafer model source");
    new ResizeObserver(() => this.editor.resize()).observe(element);
  }
  activate(): void {
    const doc = this.workspace.document()!, target = this.workspace.active;
    if (this.currentId === doc.source.documentId) return;
    let session = this.sessions.get(doc.source.documentId);
    if (!session) {
      session = ace.createEditSession(doc.source.files[doc.source.entry]!, "ace/mode/clafer");
      session.setUseWorker(false);
      session.setTabSize(2);
      session.setUseSoftTabs(true);
      const bound = session, id = doc.source.documentId, entry = doc.source.entry;
      session.on("change", () => {
        if (this.workspace.document(target)?.source.documentId === id) {
          this.workspace.editFile(entry, bound.getValue(), target);
          this.changed();
        }
      });
      this.sessions.set(doc.source.documentId, session);
    }
    this.currentId = doc.source.documentId;
    this.editor.setSession(session);
    for (const [id, old] of this.sessions) {
      const retained = (["ide", "configure", "optimize"] as const).some(tool => (["draft", "reference"] as const).some(slot =>
        this.workspace.document({ tool, slot })?.source.documentId === id));
      if (!retained) { old.destroy(); this.sessions.delete(id); }
    }
    this.editor.resize();
  }
  undo(): void { this.editor.undo(); this.editor.focus(); }
  redo(): void { this.editor.redo(); this.editor.focus(); }
  find(): void { this.editor.execCommand("find"); }
  fold(): void { this.editor.session.foldAll(); }
  unfold(): void { this.editor.session.unfold(); }
}
