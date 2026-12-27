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
  private readonly selectedFiles = new Map<string, string>();
  file = "";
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
    const chosen = this.selectedFiles.get(doc.source.documentId);
    this.file = chosen && Object.hasOwn(doc.source.files, chosen) ? chosen : doc.source.entry;
    const key = `${doc.source.documentId}\0${this.file}`;
    if (this.currentId === key) return;
    let session = this.sessions.get(key);
    if (!session) {
      session = ace.createEditSession(doc.source.files[this.file]!, "ace/mode/clafer");
      session.setUseWorker(false);
      session.setTabSize(2);
      session.setUseSoftTabs(true);
      const bound = session, id = doc.source.documentId, entry = this.file;
      session.on("change", () => {
        if (this.workspace.document(target)?.source.documentId === id) {
          this.workspace.editFile(entry, bound.getValue(), target);
          this.changed();
        }
      });
      this.sessions.set(key, session);
    }
    this.currentId = key;
    this.editor.setSession(session);
    for (const [key, old] of this.sessions) {
      const [id, file] = key.split("\0");
      const retained = (["ide", "configure", "optimize"] as const).some(tool => (["draft", "reference"] as const).some(slot =>
        this.workspace.document({ tool, slot })?.source.documentId === id && Object.hasOwn(this.workspace.document({ tool, slot })!.source.files, file!)));
      if (!retained) { old.destroy(); this.sessions.delete(key); }
    }
    for (const id of this.selectedFiles.keys()) if (![...this.sessions.keys()].some(key => key.startsWith(`${id}\0`))) this.selectedFiles.delete(id);
    this.editor.resize();
  }
  selectFile(file: string): void {
    const doc = this.workspace.document()!;
    if (!Object.hasOwn(doc.source.files, file)) throw new Error("Unknown source file");
    this.selectedFiles.set(doc.source.documentId, file); this.activate(); this.changed();
  }
  undo(): void { this.editor.undo(); this.editor.focus(); }
  redo(): void { this.editor.redo(); this.editor.focus(); }
  find(): void { this.editor.execCommand("find"); }
  fold(): void { this.editor.session.foldAll(); }
  unfold(): void { this.editor.session.unfold(); }
}
